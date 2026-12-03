/*
# Phase 3 — Server-Side Candidate Scoring Inside public.get_feed

## Purpose
Replaces the Phase 1 placeholder seam score inside `public.get_feed` with the full
weighted linear scoring model, driven exclusively by the single active `public.feed_weights`
row (without altering any weight values in this migration, keeping logic changes strictly
separable from weight tuning).

## Scoring Order & Design Rationale (for future human tuners)
1. **Candidate Pool (90 days, <= 300 rows, reviewed + active only):**
   Pulls up to 300 published, moderator-reviewed (`reviewed_at IS NOT NULL`), active
   videos from the last 90 days. Includes a cold-catalog safety union ONLY when the
   entire database has fewer than `p_limit` videos inside the 90-day window so cold
   environments never return an empty screen.
2. **Length-Bucket Normalised `p_complete` (`w_complete`):**
   Raw watch seconds and raw completion rates punish or reward duration unfairly.
   Candidates are grouped into 4 duration buckets (`<=15s`, `16-45s`, `46-120s`, `>120s`),
   Bayesian-smoothed `(completes + 3*0.35)/(impressions + 3)`, and divided by their own
   bucket's median (`PERCENTILE_CONT(0.5)`). A 9s clip with strong replays competes
   against other <=15s clips, not 3-minute videos.
3. **Disinterest (`- w_skip_penalty * skip_rate`, separate subtracted term):**
   Computed per tag where `exposures >= 10` (viewer-scoped first when `>= 10` exposures
   exist for this viewer/session, falling back to 0.5x global `tag_stats` where global
   `exposures >= 10`). Kept strictly SEPARATE from positive interest and subtracted,
   because "stop showing me this" is stronger and qualitatively different from "neutral".
4. **Interest (`+ w_interest * MAX(tag_interest)`, 3 decayed timescales):**
   Three decayed counters per `(user_id OR session_id)` per tag:
   - Session mood: 30-minute half-life `EXP(-ln(2) * minutes_ago / 30)`
   - Weekly habit: 7-day half-life `EXP(-ln(2) * days_ago / 7)`
   - Lifetime taste: log-damped cumulative positives `LN(1 + positives)`
   Evaluates `MAX(tag_interest)` across a candidate's tags (BEST-matching tag, never
   `AVG`, which dilutes specific sub-interests into mush). Zeroed for anonymous viewers
   prior to clearing the 18+ age gate.
5. **Freshness (`+ w_fresh * EXP(-hours_since / 72)`):**
   Smooth 72-hour e-folding decay so new uploads get timely lift without hard cliff drops.
6. **Randomised-Position Debiasing (`pos_bias_correction`):**
   Strictly `0.0` until `>= 200` resolved randomised impressions exist in `feed_served`;
   once unlocked, credits videos whose historical impressions were disproportionately
   served in lower slots (`position_randomised >= 4`) relative to slot 1 propensity.
*/

CREATE OR REPLACE FUNCTION public.get_feed(
  p_limit integer DEFAULT 10,
  p_session_id text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_allow_personalise boolean DEFAULT false,
  p_exclude_video_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS TABLE (
  id uuid,
  title text,
  description text,
  video_url text,
  thumbnail_url text,
  duration_seconds integer,
  uploader_id uuid,
  uploader_display_name text,
  uploader_avatar_url text,
  is_active boolean,
  status text,
  visibility text,
  hls_master_url text,
  category text,
  tags text[],
  view_count integer,
  like_count integer,
  comment_count integer,
  share_count integer,
  created_at timestamptz,
  quality_score real,
  trending_score real,
  feed_bucket text,
  weights_version integer,
  served_id uuid,
  "position" integer,
  position_randomised integer
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 30);
  v_viewer uuid := coalesce(p_user_id, auth.uid());
  -- Privacy & age-gate rule: anonymous users never get personalised ranking before clearing 18+ gate.
  v_can_personalise boolean := (v_viewer IS NOT NULL) OR coalesce(p_allow_personalise, false);
  v_session text := CASE
    WHEN v_can_personalise THEN coalesce(nullif(trim(p_session_id), ''), 'pulse-cold-session')
    ELSE 'pulse-unverified-cold'
  END;
  v_excluded uuid[] := coalesce(p_exclude_video_ids, '{}'::uuid[]);

  -- Active weights row loaded ONCE per request
  v_weights public.feed_weights%ROWTYPE;
  v_weights_found boolean := false;

  -- Causal position-bias sample gate (0 correction until >= 200 randomised outcomes exist)
  v_rand_resolved_count bigint := 0;
  v_slot1_complete_rate real := 0.0;
  v_deep_complete_rate real := 0.0;
  v_pos_debias_factor real := 0.0;

  -- Candidate & randomisation buffers
  v_ids uuid[];
  v_buckets text[];
  v_pos_rand integer[];
  v_was_rand boolean[];
  v_batch_len integer;
  v_idx integer;
  v_swap_idx integer;
  v_tmp_pos integer;
BEGIN
  -- ==========================================================================
  -- STEP 1: Load active feed_weights row once (with logged fallback if absent)
  -- ==========================================================================
  SELECT fw.*
  INTO v_weights
  FROM public.feed_weights fw
  WHERE fw.is_active = true
  LIMIT 1;

  v_weights_found := FOUND;

  IF NOT v_weights_found THEN
    v_weights.version := 0;
    v_weights.w_complete := 1.0;
    v_weights.w_like := 0.6;
    v_weights.w_send := 0.8;
    v_weights.w_skip_penalty := 1.2;
    v_weights.w_interest := 0.9;
    v_weights.w_fresh := 0.5;
    v_weights.w_similarity := 0.4;
    v_weights.w_explore := 0.5;
    v_weights.w_local := 0.2;

    RAISE WARNING '[get_feed] No active row in public.feed_weights; using code default (version=0)';

    INSERT INTO public.feed_system_warnings (code, message, details)
    VALUES (
      'MISSING_ACTIVE_FEED_WEIGHTS',
      'No is_active=true row found in public.feed_weights; used hardcoded fallback defaults.',
      jsonb_build_object('fallback_version', 0, 'session_personalised', v_can_personalise)
    );
  END IF;

  -- ==========================================================================
  -- STEP 2: Evaluate whether enough randomised-position data exists (>= 200)
  --         to enable empirical position-bias correction; strictly 0 until then.
  -- ==========================================================================
  SELECT count(*)
  INTO v_rand_resolved_count
  FROM public.feed_served fs
  WHERE fs.was_randomised = true
    AND fs.outcome_at IS NOT NULL;

  IF v_rand_resolved_count >= 200 THEN
    SELECT
      coalesce(
        avg(CASE WHEN fs.outcome = 'complete' OR fs.did_complete THEN 1.0 ELSE 0.0 END)
          FILTER (WHERE fs.position_randomised <= 2),
        0.35
      )::real,
      coalesce(
        avg(CASE WHEN fs.outcome = 'complete' OR fs.did_complete THEN 1.0 ELSE 0.0 END)
          FILTER (WHERE fs.position_randomised >= 4),
        0.35
      )::real
    INTO v_slot1_complete_rate, v_deep_complete_rate
    FROM public.feed_served fs
    WHERE fs.was_randomised = true
      AND fs.outcome_at IS NOT NULL;

    -- Positive when top slots enjoy higher completion purely from position advantage
    v_pos_debias_factor := least(
      0.35::real,
      greatest(0.0::real, (v_slot1_complete_rate - v_deep_complete_rate))
    );
  ELSE
    v_pos_debias_factor := 0.0;
  END IF;

  -- ==========================================================================
  -- STEP 3: Candidate Pool -> Length-Normalised p_complete -> Separate Skip
  --         Disinterest -> 3-Window Best-Tag Interest -> Freshness -> ORDER BY
  -- ==========================================================================
  WITH viewer_follows AS (
    SELECT f.following_id
    FROM public.follows f
    WHERE v_can_personalise
      AND v_viewer IS NOT NULL
      AND f.follower_id = v_viewer
  ),
  viewer_seen AS (
    SELECT vwp.video_id
    FROM public.video_watch_progress vwp
    WHERE v_can_personalise
      AND v_viewer IS NOT NULL
      AND vwp.user_id = v_viewer
      AND (vwp.completed = true OR vwp.updated_at > now() - interval '7 days')
    UNION
    SELECT fs.video_id
    FROM public.feed_served fs
    WHERE v_can_personalise
      AND fs.session_id = v_session
      AND fs.served_at > now() - interval '6 hours'
  ),

  -- 3a. Candidate Pool: reviewed + active only, last 90 days, capped at 300.
  --     Includes a fallback slice ONLY if < v_limit videos exist in the 90d window
  --     so cold start on older seed catalogs never returns empty.
  recent_90d_pool AS (
    SELECT v.id
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status = 'published'
      AND v.reviewed_at IS NOT NULL
      AND v.visibility IN ('public', 'age_restricted')
      AND v.created_at >= now() - interval '90 days'
    ORDER BY v.trending_score DESC, v.created_at DESC
    LIMIT 300
  ),
  fallback_older_pool AS (
    SELECT v.id
    FROM public.videos v
    WHERE (SELECT count(*) FROM recent_90d_pool) < v_limit
      AND v.is_active = true
      AND v.status = 'published'
      AND v.reviewed_at IS NOT NULL
      AND v.visibility IN ('public', 'age_restricted')
      AND v.created_at < now() - interval '90 days'
    ORDER BY v.created_at DESC
    LIMIT 50
  ),
  candidate_ids AS (
    SELECT id FROM recent_90d_pool
    UNION
    SELECT id FROM fallback_older_pool
  ),

  -- 3b. Viewer/session history for personal disinterest & 3-window interest counters
  viewer_tag_events AS (
    SELECT
      lower(trim(tag_elem)) AS tag,
      fs.served_at,
      fs.outcome,
      fs.did_complete,
      fs.did_skip,
      fs.did_like,
      fs.did_save,
      fs.did_send,
      -- Positive action strength used by the 3 decayed interest counters
      greatest(
        CASE WHEN fs.did_send OR fs.outcome = 'send' THEN 2.0 ELSE 0.0 END,
        CASE WHEN fs.did_save OR fs.outcome = 'save' THEN 1.6 ELSE 0.0 END,
        CASE WHEN fs.did_like OR fs.outcome = 'like' THEN 1.4 ELSE 0.0 END,
        CASE WHEN fs.did_complete OR fs.outcome = 'complete' THEN 1.0 ELSE 0.0 END
      )::real AS pos_weight
    FROM public.feed_served fs
    JOIN public.videos v ON v.id = fs.video_id
    CROSS JOIN LATERAL unnest(v.tags) AS tag_elem
    WHERE v_can_personalise
      AND (
        (v_viewer IS NOT NULL AND fs.user_id = v_viewer)
        OR (v_session <> 'pulse-unverified-cold' AND fs.session_id = v_session)
      )
      AND trim(tag_elem) <> ''
  ),

  -- 3c. Disinterest table per tag (ONLY where exposures >= 10, strictly separate from interest)
  viewer_tag_disinterest AS (
    SELECT
      vte.tag,
      count(*)::bigint AS viewer_exposures,
      (count(*) FILTER (WHERE vte.did_skip OR vte.outcome = 'skip'))::real / count(*)::real AS viewer_skip_rate
    FROM viewer_tag_events vte
    GROUP BY vte.tag
    HAVING count(*) >= 10
  ),
  effective_tag_disinterest AS (
    -- Personal skip_rate (when viewer has >=10 exposures on tag) takes priority;
    -- otherwise global tag_stats skip_rate (where global exposures >=10) provides a 0.5x prior.
    SELECT
      coalesce(vtd.tag, gts.tag) AS tag,
      coalesce(vtd.viewer_skip_rate, 0.5 * gts.skip_rate)::real AS skip_rate
    FROM viewer_tag_disinterest vtd
    FULL OUTER JOIN (
      SELECT ts.tag, ts.skip_rate
      FROM public.tag_stats ts
      WHERE ts.exposures >= 10
    ) gts ON gts.tag = vtd.tag
  ),

  -- 3d. Interest table per tag: 3 decayed counters (30m session, 7d week, lifetime)
  --     Also folds in legacy signed-in user_tag_affinities as a gentle lifetime floor.
  viewer_tag_interest AS (
    SELECT
      vte.tag,
      -- Counter 1: Session mood (30-minute half-life: ln(2) = 0.693147)
      sum(
        vte.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - vte.served_at)) / 60.0, 0.0) / 30.0)
      )::real AS c_session_30m,
      -- Counter 2: Weekly habit (7-day half-life)
      sum(
        vte.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - vte.served_at)) / 86400.0, 0.0) / 7.0)
      )::real AS c_week_7d,
      -- Counter 3: Lifetime log-compressed cumulative positive weight
      ln(1.0 + sum(vte.pos_weight))::real AS c_lifetime
    FROM viewer_tag_events vte
    WHERE vte.pos_weight > 0
    GROUP BY vte.tag
  ),
  combined_tag_interest AS (
    SELECT
      coalesce(vti.tag, lower(trim(uta.tag))) AS tag,
      (
        0.50 * least(coalesce(vti.c_session_30m, 0.0), 4.0)
        + 0.30 * least(coalesce(vti.c_week_7d, 0.0), 6.0)
        + 0.20 * least(
            greatest(coalesce(vti.c_lifetime, 0.0), ln(1.0 + coalesce(uta.affinity_score, 0.0)) * 0.5),
            4.0
          )
      )::real AS tag_affinity
    FROM viewer_tag_interest vti
    FULL OUTER JOIN (
      SELECT tag, affinity_score
      FROM public.user_tag_affinities
      WHERE v_can_personalise AND v_viewer IS NOT NULL AND user_id = v_viewer
    ) uta ON lower(trim(uta.tag)) = vti.tag
  ),

  -- 3e. Raw per-candidate rates & duration bucket assignment for median normalisation
  candidate_raw_metrics AS (
    SELECT
      v.id,
      v.uploader_id,
      v.created_at,
      coalesce(v.tags, '{}'::text[]) AS tags,
      CASE
        WHEN coalesce(v.duration_seconds, 0) <= 15 THEN 'xs_0_15'
        WHEN v.duration_seconds <= 45 THEN 'sm_16_45'
        WHEN v.duration_seconds <= 120 THEN 'md_46_120'
        ELSE 'lg_121_plus'
      END AS duration_bucket,
      coalesce(vs.impressions, 0) AS impressions,
      -- Smoothed completion rate before length-bucket normalisation
      ((coalesce(vs.completes, 0)::real + (3.0 * 0.35)) / (coalesce(vs.impressions, 0)::real + 3.0))::real AS raw_p_complete,
      -- Smoothed positive engagement rates
      ((coalesce(vs.likes, 0)::real + 0.40) / (coalesce(vs.impressions, 0)::real + 5.0))::real AS p_like,
      (((coalesce(vs.sends, 0)::real + 0.6 * coalesce(vs.saves, 0)::real) + 0.15) / (coalesce(vs.impressions, 0)::real + 5.0))::real AS p_send,
      -- Average historical served position for causal position-bias adjustment
      (
        SELECT avg(fs2.position_randomised)::real
        FROM public.feed_served fs2
        WHERE v_pos_debias_factor > 0.0
          AND fs2.video_id = v.id
      ) AS avg_served_pos
    FROM candidate_ids ci
    JOIN public.videos v ON v.id = ci.id
    LEFT JOIN public.video_stats vs ON vs.video_id = v.id
  ),

  -- 3f. Compute median completion rate per length bucket
  bucket_medians AS (
    SELECT
      crm.duration_bucket,
      greatest(
        0.05::real,
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY crm.raw_p_complete))::real
      ) AS median_p_complete
    FROM candidate_raw_metrics crm
    GROUP BY crm.duration_bucket
  ),

  -- 3g. Score each candidate in exact term order using v_weights
  scored_candidates AS (
    SELECT
      crm.id,
      (
        crm.id = ANY(v_excluded)
        OR EXISTS (SELECT 1 FROM viewer_seen vsn WHERE vsn.video_id = crm.id)
      ) AS is_seen,
      -- Normalised p_complete: 1.0 = exact median for videos of similar length
      least(3.0::real, crm.raw_p_complete / bm.median_p_complete) AS norm_p_complete,
      crm.p_like,
      crm.p_send,
      -- Disinterest: worst skip_rate among candidate's tags (exposures >= 10), kept separate!
      coalesce(
        (
          SELECT max(etd.skip_rate)
          FROM unnest(crm.tags) AS ct
          JOIN effective_tag_disinterest etd ON etd.tag = lower(trim(ct))
        ),
        0.0::real
      ) AS disinterest_skip_rate,
      -- Interest: BEST-matching tag (MAX, never average!) across the 3 decayed counters
      CASE
        WHEN v_can_personalise THEN coalesce(
          (
            SELECT max(cti.tag_affinity)
            FROM unnest(crm.tags) AS ct
            JOIN combined_tag_interest cti ON cti.tag = lower(trim(ct))
          ),
          0.0::real
        )
        ELSE 0.0::real
      END AS best_tag_interest,
      -- Similarity (followed creator signal)
      CASE
        WHEN v_can_personalise AND EXISTS (
          SELECT 1 FROM viewer_follows vf WHERE vf.following_id = crm.uploader_id
        )
        THEN 1.0::real
        ELSE 0.0::real
      END AS creator_similarity,
      -- Freshness: EXP(-hours_since / 72)
      exp(-greatest(extract(epoch FROM (now() - crm.created_at)) / 3600.0, 0.0) / 72.0)::real AS freshness_decay,
      -- Cold-start boost (upgraded with top-decile hidden audience in Phase 4)
      CASE
        WHEN crm.impressions < 50 AND crm.created_at > now() - interval '48 hours'
        THEN (1.0 - (crm.impressions::real / 50.0))::real
        ELSE 0.0::real
      END AS explore_boost,
      -- Position-bias causal correction (strictly 0 until >= 200 randomised outcomes exist)
      CASE
        WHEN v_pos_debias_factor > 0.0 AND coalesce(crm.avg_served_pos, 1.0) > 3.0
        THEN (v_pos_debias_factor * least(1.0::real, (crm.avg_served_pos - 3.0) / 7.0))::real
        ELSE 0.0::real
      END AS pos_correction,
      crm.impressions,
      crm.created_at
    FROM candidate_raw_metrics crm
    JOIN bucket_medians bm ON bm.duration_bucket = crm.duration_bucket
  ),
  final_ranked AS (
    SELECT
      ranked_sub.id,
      ranked_sub.bucket_label,
      row_number() OVER (
        ORDER BY
          ranked_sub.is_seen ASC,
          ranked_sub.total_score DESC,
          ranked_sub.created_at DESC,
          ranked_sub.id ASC
      ) AS rn
    FROM (
      SELECT
        sc.id,
        sc.is_seen,
        CASE
          WHEN sc.is_seen THEN 'recycled'
          WHEN sc.best_tag_interest > 0.25 OR sc.creator_similarity > 0.0 THEN 'affinity'
          WHEN sc.impressions < 50 AND sc.created_at > now() - interval '48 hours' THEN 'cold_start'
          ELSE 'scored'
        END AS bucket_label,
        (
          (v_weights.w_complete * sc.norm_p_complete)
          + (v_weights.w_like * sc.p_like)
          + (v_weights.w_send * sc.p_send)
          - (v_weights.w_skip_penalty * sc.disinterest_skip_rate)
          + (v_weights.w_interest * sc.best_tag_interest)
          + (v_weights.w_similarity * sc.creator_similarity)
          + (v_weights.w_fresh * sc.freshness_decay)
          + (v_weights.w_explore * sc.explore_boost)
          + sc.pos_correction
          + CASE
              WHEN v_can_personalise
              THEN (((hashtext(v_session || ':' || sc.id::text) & 2147483647)::real / 2147483647.0) - 0.5) * 0.08
              ELSE 0.0
            END
        )::real AS total_score,
        sc.created_at
      FROM scored_candidates sc
    ) ranked_sub
    ORDER BY rn ASC
    LIMIT v_limit
  )
  SELECT
    coalesce(array_agg(fr.id ORDER BY fr.rn ASC), '{}'::uuid[]),
    coalesce(array_agg(fr.bucket_label ORDER BY fr.rn ASC), '{}'::text[])
  INTO v_ids, v_buckets
  FROM final_ranked fr;

  v_batch_len := coalesce(cardinality(v_ids), 0);
  IF v_batch_len = 0 THEN
    RETURN;
  END IF;

  -- ==========================================================================
  -- STEP 4: Apply ~10% Randomised Position Offset & Log to public.feed_served
  -- ==========================================================================
  v_pos_rand := ARRAY(SELECT g FROM generate_series(1, v_batch_len) AS g);
  v_was_rand := ARRAY(SELECT false FROM generate_series(1, v_batch_len));

  IF v_batch_len >= 2 THEN
    FOR v_idx IN 1..v_batch_len LOOP
      IF random() < 0.10 THEN
        v_swap_idx := 1 + floor(random() * (v_batch_len - 1))::integer;
        IF v_swap_idx >= v_idx THEN
          v_swap_idx := v_swap_idx + 1;
        END IF;

        v_tmp_pos := v_pos_rand[v_idx];
        v_pos_rand[v_idx] := v_pos_rand[v_swap_idx];
        v_pos_rand[v_swap_idx] := v_tmp_pos;

        v_was_rand[v_idx] := true;
        v_was_rand[v_swap_idx] := true;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.videos
  SET impression_count = impression_count + 1
  WHERE public.videos.id = ANY(v_ids);

  RETURN QUERY
  WITH inserted_impressions AS (
    INSERT INTO public.feed_served (
      session_id,
      video_id,
      user_id,
      position,
      position_randomised,
      was_randomised,
      weights_version
    )
    SELECT
      v_session,
      v_ids[i],
      v_viewer,
      i AS true_pos,
      v_pos_rand[i] AS rand_pos,
      v_was_rand[i] AS is_rand,
      v_weights.version
    FROM generate_series(1, v_batch_len) AS i
    RETURNING
      public.feed_served.id AS served_row_id,
      public.feed_served.video_id AS served_video_id,
      public.feed_served.position AS true_position,
      public.feed_served.position_randomised AS served_position
  )
  SELECT
    v.id,
    v.title,
    v.description,
    v.video_url,
    v.thumbnail_url,
    coalesce(v.duration_seconds, 0)::integer AS duration_seconds,
    v.uploader_id,
    p.display_name AS uploader_display_name,
    p.avatar_url AS uploader_avatar_url,
    v.is_active,
    v.status::text AS status,
    v.visibility::text AS visibility,
    v.hls_master_url,
    v.category,
    coalesce(v.tags, '{}'::text[]) AS tags,
    v.view_count,
    v.like_count,
    v.comment_count,
    v.share_count,
    v.created_at,
    v.quality_score,
    v.trending_score,
    v_buckets[ii.true_position] AS feed_bucket,
    v_weights.version AS weights_version,
    ii.served_row_id AS served_id,
    ii.true_position AS "position",
    ii.served_position AS position_randomised
  FROM inserted_impressions ii
  JOIN public.videos v ON v.id = ii.served_video_id
  LEFT JOIN public.profiles p ON p.id = v.uploader_id
  ORDER BY ii.served_position ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_feed(integer, text, uuid, boolean, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_feed(integer, text, uuid, boolean, uuid[]) TO service_role;
