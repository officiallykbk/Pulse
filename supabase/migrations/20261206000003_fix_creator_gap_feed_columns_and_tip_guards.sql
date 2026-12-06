/*
# Creator Gap Post-Implementation Fixes & Security Hardening

## Summary
1. Enforce `https://` format + length cap on `profiles.external_url`.
2. Fix `on_comment_created()` & `on_comment_deleted()` with `SECURITY DEFINER` so RLS on `public.videos`
   never blocks viewer comment counter updates, and backfill `videos.comment_count`.
3. Harden `enforce_video_upload_defaults()` to lock immutable owner/counter/score columns on client
   updates and validate that `pinned_comment_id` belongs to the same video.
4. Recreate `public.get_feed(...)` to return `uploader_tips_enabled`, `comments_enabled`,
   `pinned_comment_id`, `audio_track_id`, and `audio_title`.
5. Fix `get_creator_studio_overview(p_days)` to aggregate time-windowed activity across ALL of a
   creator's videos (including older uploads receiving recent engagement) and clamp completion rates.
*/

-- ============================================================================
-- 1. Enforce valid https:// format on profiles.external_url
-- ============================================================================
UPDATE public.profiles
SET external_url = NULL
WHERE external_url IS NOT NULL
  AND (
    external_url !~ '^https://[^[:space:]]+\.[^[:space:]]+$'
    OR char_length(external_url) > 300
  );

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_external_url_https_chk;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_external_url_https_chk
  CHECK (
    external_url IS NULL
    OR (
      external_url ~ '^https://[^[:space:]]+\.[^[:space:]]+$'
      AND char_length(external_url) <= 300
    )
  );

-- ============================================================================
-- 2. Fix comment count triggers (SECURITY DEFINER) & backfill comment_count
-- ============================================================================
CREATE OR REPLACE FUNCTION public.on_comment_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET comment_count = comment_count + 1
  WHERE id = NEW.video_id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.on_comment_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET comment_count = GREATEST(comment_count - 1, 0)
  WHERE id = OLD.video_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.on_comment_created() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.on_comment_deleted() FROM PUBLIC, anon, authenticated;

UPDATE public.videos v
SET comment_count = sub.cnt
FROM (
  SELECT v2.id, count(c.id)::integer AS cnt
  FROM public.videos v2
  LEFT JOIN public.comments c ON c.video_id = v2.id
  GROUP BY v2.id
) sub
WHERE v.id = sub.id
  AND v.comment_count IS DISTINCT FROM sub.cnt;

-- ============================================================================
-- 3. Harden enforce_video_upload_defaults (counter/owner lock + pin validation)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_video_upload_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_moderator boolean := false;
BEGIN
  IF NEW.pinned_comment_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.pinned_comment_id IS DISTINCT FROM OLD.pinned_comment_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.comments c
      WHERE c.id = NEW.pinned_comment_id
        AND c.video_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Pinned comment must belong to this video';
    END IF;
  END IF;

  IF current_user IN ('anon', 'authenticated') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    ) INTO v_is_moderator;

    IF NOT v_is_moderator THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status NOT IN ('published', 'uploaded', 'uploading') THEN
          NEW.status := 'published';
        END IF;
        NEW.is_active := (NEW.visibility <> 'private' AND NEW.status = 'published');
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
        NEW.rejection_reason := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        -- Preserve immutable ownership, engagement counters, ranking scores & moderator audit metadata
        NEW.uploader_id := OLD.uploader_id;
        NEW.view_count := OLD.view_count;
        NEW.like_count := OLD.like_count;
        NEW.comment_count := OLD.comment_count;
        NEW.share_count := OLD.share_count;
        NEW.impression_count := OLD.impression_count;
        NEW.completion_count := OLD.completion_count;
        NEW.skip_count := OLD.skip_count;
        NEW.save_count := OLD.save_count;
        NEW.quality_score := OLD.quality_score;
        NEW.trending_score := OLD.trending_score;

        NEW.reviewed_by := OLD.reviewed_by;
        NEW.reviewed_at := OLD.reviewed_at;
        NEW.rejection_reason := OLD.rejection_reason;

        -- Creators cannot overturn a moderator rejection or failed transcode
        IF OLD.status IN ('rejected', 'failed') THEN
          NEW.status := OLD.status;
          NEW.is_active := false;
        ELSE
          IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('published', 'uploaded') THEN
            NEW.status := OLD.status;
          END IF;
          NEW.is_active := (NEW.visibility <> 'private' AND NEW.status IN ('published', 'ready'));
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_video_upload_defaults() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. Update public.get_feed to expose Creator Gap fields to video cards
-- ============================================================================
DROP FUNCTION IF EXISTS public.get_feed(integer, text, uuid, boolean, uuid[]);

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
  uploader_tips_enabled boolean,
  is_active boolean,
  status text,
  visibility text,
  comments_enabled boolean,
  pinned_comment_id uuid,
  hls_master_url text,
  category text,
  tags text[],
  audio_track_id text,
  audio_title text,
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
  v_can_personalise boolean := (v_viewer IS NOT NULL) OR coalesce(p_allow_personalise, false);
  v_session text := CASE
    WHEN v_can_personalise THEN coalesce(nullif(trim(p_session_id), ''), 'pulse-cold-session')
    ELSE 'pulse-unverified-cold'
  END;
  v_excluded uuid[] := coalesce(p_exclude_video_ids, '{}'::uuid[]);

  v_weights public.feed_weights%ROWTYPE;
  v_weights_found boolean := false;

  v_rand_resolved_count bigint := 0;
  v_slot1_complete_rate real := 0.0;
  v_deep_complete_rate real := 0.0;
  v_pos_debias_factor real := 0.0;

  c_ids uuid[];
  c_creators uuid[];
  c_ptags text[];
  c_audios text[];
  c_under20 boolean[];
  c_buckets text[];
  c_used boolean[];
  v_cand_count integer := 0;

  h_creators uuid[] := '{}'::uuid[];
  h_ptags text[] := '{}'::text[];
  h_audios text[] := '{}'::text[];
  v_hist_len integer := 0;

  v_ids uuid[] := '{}'::uuid[];
  v_sel_creators uuid[] := '{}'::uuid[];
  v_sel_ptags text[] := '{}'::text[];
  v_sel_audios text[] := '{}'::text[];
  v_buckets text[] := '{}'::text[];
  v_batch_len integer := 0;

  v_slot integer;
  v_pos_in_10 integer;
  v_under20_in_window integer := 0;
  v_chosen integer;
  v_k integer;
  v_win_start integer;
  v_w integer;
  v_violates boolean;

  v_pos_rand integer[];
  v_was_rand boolean[];
  v_idx integer;
  v_swap_idx integer;
  v_tmp_pos integer;
  v_swap_ok boolean;
  v_other integer;
BEGIN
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

    v_pos_debias_factor := least(
      0.35::real,
      greatest(0.0::real, (v_slot1_complete_rate - v_deep_complete_rate))
    );
  ELSE
    v_pos_debias_factor := 0.0;
  END IF;

  IF v_can_personalise AND v_session <> 'pulse-unverified-cold' THEN
    SELECT
      coalesce(array_agg(recent.uploader_id ORDER BY recent.served_at ASC, recent.position_randomised ASC), '{}'::uuid[]),
      coalesce(array_agg(recent.primary_tag ORDER BY recent.served_at ASC, recent.position_randomised ASC), '{}'::text[]),
      coalesce(array_agg(recent.audio_track_id ORDER BY recent.served_at ASC, recent.position_randomised ASC), '{}'::text[])
    INTO h_creators, h_ptags, h_audios
    FROM (
      SELECT
        v.uploader_id,
        nullif(lower(trim(v.tags[1])), '') AS primary_tag,
        nullif(trim(v.audio_track_id), '') AS audio_track_id,
        fs.served_at,
        fs.position_randomised
      FROM public.feed_served fs
      JOIN public.videos v ON v.id = fs.video_id
      WHERE fs.session_id = v_session
        AND fs.served_at > now() - interval '2 hours'
      ORDER BY fs.served_at DESC, fs.position_randomised DESC
      LIMIT 5
    ) recent;
  END IF;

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
  creator_totals AS MATERIALIZED (
    SELECT
      v.uploader_id,
      coalesce(sum(v.view_count), 0)::bigint AS creator_total_views
    FROM public.videos v
    WHERE v.uploader_id IS NOT NULL
      AND v.is_active = true
      AND v.status IN ('published', 'ready')
    GROUP BY v.uploader_id
  ),
  under20_creators AS MATERIALIZED (
    SELECT ct.uploader_id
    FROM creator_totals ct
    WHERE ct.creator_total_views < 20
  ),
  recent_main_pool AS (
    SELECT v.id
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status IN ('published', 'ready')
      AND v.visibility IN ('public', 'age_restricted')
      AND v.created_at >= now() - interval '90 days'
    ORDER BY v.trending_score DESC, v.quality_score DESC, v.created_at DESC
    LIMIT 250
  ),
  recent_explore_pool AS (
    SELECT v.id
    FROM under20_creators u20
    CROSS JOIN LATERAL (
      SELECT v2.id, v2.created_at
      FROM public.videos v2
      WHERE v2.uploader_id = u20.uploader_id
        AND v2.is_active = true
        AND v2.status IN ('published', 'ready')
        AND v2.visibility IN ('public', 'age_restricted')
        AND v2.created_at >= now() - interval '90 days'
      ORDER BY v2.created_at DESC
      LIMIT 3
    ) v
    ORDER BY v.created_at DESC
    LIMIT 50
  ),
  recent_90d_union AS MATERIALIZED (
    SELECT id FROM recent_main_pool
    UNION
    SELECT id FROM recent_explore_pool
  ),
  fallback_older_pool AS (
    SELECT v.id
    FROM public.videos v
    WHERE (SELECT count(*) FROM recent_90d_union) < v_limit
      AND v.is_active = true
      AND v.status IN ('published', 'ready')
      AND v.visibility IN ('public', 'age_restricted')
      AND v.created_at < now() - interval '90 days'
    ORDER BY v.created_at DESC
    LIMIT 50
  ),
  candidate_ids AS MATERIALIZED (
    SELECT id FROM recent_90d_union
    UNION
    SELECT id FROM fallback_older_pool
  ),
  candidate_served_stats AS MATERIALIZED (
    SELECT
      fs.video_id,
      count(*)::bigint AS served_impressions,
      count(*) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS served_completes,
      count(*) FILTER (WHERE fs.outcome = 'like' OR fs.did_like)::bigint AS served_likes,
      count(*) FILTER (WHERE fs.outcome = 'save' OR fs.did_save)::bigint AS served_saves,
      count(*) FILTER (WHERE fs.outcome = 'send' OR fs.did_send)::bigint AS served_sends,
      avg(fs.position_randomised)::real AS avg_served_pos
    FROM candidate_ids ci
    JOIN public.feed_served fs ON fs.video_id = ci.id
    GROUP BY fs.video_id
  ),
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
  viewer_tag_disinterest AS (
    SELECT
      vte.tag,
      (count(*) FILTER (WHERE vte.did_skip OR vte.outcome = 'skip'))::real / count(*)::real AS viewer_skip_rate
    FROM viewer_tag_events vte
    GROUP BY vte.tag
    HAVING count(*) >= 10
  ),
  effective_tag_disinterest AS MATERIALIZED (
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
  viewer_tag_interest AS (
    SELECT
      vte.tag,
      sum(
        vte.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - vte.served_at)) / 60.0, 0.0) / 30.0)
      )::real AS c_session_30m,
      sum(
        vte.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - vte.served_at)) / 86400.0, 0.0) / 7.0)
      )::real AS c_week_7d,
      ln(1.0 + sum(vte.pos_weight))::real AS c_lifetime
    FROM viewer_tag_events vte
    WHERE vte.pos_weight > 0
    GROUP BY vte.tag
  ),
  combined_tag_interest AS MATERIALIZED (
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
  candidate_raw_metrics AS MATERIALIZED (
    SELECT
      v.id,
      v.uploader_id,
      v.created_at,
      v.view_count,
      coalesce(v.tags, '{}'::text[]) AS tags,
      nullif(lower(trim(v.tags[1])), '') AS primary_tag,
      nullif(trim(v.audio_track_id), '') AS audio_track_id,
      (v.uploader_id IS NOT NULL AND coalesce(ct.creator_total_views, 0) < 20) AS is_under20_creator,
      (
        upper(coalesce(trim(prof.country_code), '')) = 'GH'
        OR (
          prof.country_code IS NULL
          AND coalesce(v.tags, '{}'::text[]) && ARRAY['ghana', 'accra', 'kumasi', 'tema', 'tamale', 'takoradi', 'cape_coast']::text[]
        )
      ) AS is_ghana_local,
      CASE
        WHEN coalesce(v.duration_seconds, 0) <= 15 THEN 'xs_0_15'
        WHEN v.duration_seconds <= 45 THEN 'sm_16_45'
        WHEN v.duration_seconds <= 120 THEN 'md_46_120'
        ELSE 'lg_121_plus'
      END AS duration_bucket,
      greatest(coalesce(css.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint) AS impressions,
      (
        (greatest(coalesce(css.served_completes, 0), v.completion_count::bigint)::real + (3.0 * 0.35))
        / (greatest(coalesce(css.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 3.0)
      )::real AS raw_p_complete,
      (
        (greatest(coalesce(css.served_likes, 0), v.like_count::bigint)::real + 0.40)
        / (greatest(coalesce(css.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 5.0)
      )::real AS p_like,
      (
        ((greatest(coalesce(css.served_sends, 0), v.share_count::bigint)::real + 0.6 * greatest(coalesce(css.served_saves, 0), v.save_count::bigint)::real) + 0.15)
        / (greatest(coalesce(css.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 5.0)
      )::real AS p_send,
      css.avg_served_pos
    FROM candidate_ids ci
    JOIN public.videos v ON v.id = ci.id
    LEFT JOIN candidate_served_stats css ON css.video_id = v.id
    LEFT JOIN creator_totals ct ON ct.uploader_id = v.uploader_id
    LEFT JOIN public.profiles prof ON prof.id = v.uploader_id
  ),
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
  primary_tag_deciles AS (
    SELECT
      crm.primary_tag,
      (percentile_cont(0.90) WITHIN GROUP (ORDER BY crm.raw_p_complete))::real AS p90_p_complete
    FROM candidate_raw_metrics crm
    WHERE crm.primary_tag IS NOT NULL
    GROUP BY crm.primary_tag
  ),
  scored_candidates AS (
    SELECT
      crm.id,
      crm.uploader_id,
      crm.primary_tag,
      crm.audio_track_id,
      crm.is_under20_creator,
      crm.is_ghana_local,
      (
        crm.id = ANY(v_excluded)
        OR EXISTS (SELECT 1 FROM viewer_seen vsn WHERE vsn.video_id = crm.id)
      ) AS is_seen,
      least(3.0::real, crm.raw_p_complete / bm.median_p_complete) AS norm_p_complete,
      crm.p_like,
      crm.p_send,
      (
        crm.view_count < 50
        AND ptd.p90_p_complete IS NOT NULL
        AND crm.raw_p_complete >= ptd.p90_p_complete
      ) AS is_hidden_audience,
      coalesce(
        (
          SELECT max(etd.skip_rate)
          FROM unnest(crm.tags) AS ct
          JOIN effective_tag_disinterest etd ON etd.tag = lower(trim(ct))
        ),
        0.0::real
      ) AS disinterest_skip_rate,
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
      CASE
        WHEN v_can_personalise AND EXISTS (
          SELECT 1 FROM viewer_follows vf WHERE vf.following_id = crm.uploader_id
        )
        THEN 1.0::real
        ELSE 0.0::real
      END AS creator_similarity,
      exp(-greatest(extract(epoch FROM (now() - crm.created_at)) / 3600.0, 0.0) / 72.0)::real AS freshness_decay,
      greatest(
        CASE
          WHEN crm.view_count < 50
            AND ptd.p90_p_complete IS NOT NULL
            AND crm.raw_p_complete >= ptd.p90_p_complete
          THEN 1.0::real
          ELSE 0.0::real
        END,
        CASE
          WHEN crm.impressions < 50 AND crm.created_at > now() - interval '48 hours'
          THEN (1.0 - (crm.impressions::real / 50.0))::real
          ELSE 0.0::real
        END
      )::real AS explore_boost,
      CASE
        WHEN v_pos_debias_factor > 0.0 AND coalesce(crm.avg_served_pos, 1.0) > 3.0
        THEN (v_pos_debias_factor * least(1.0::real, (crm.avg_served_pos - 3.0) / 7.0))::real
        ELSE 0.0::real
      END AS pos_correction,
      crm.impressions,
      crm.created_at
    FROM candidate_raw_metrics crm
    JOIN bucket_medians bm ON bm.duration_bucket = crm.duration_bucket
    LEFT JOIN primary_tag_deciles ptd ON ptd.primary_tag = crm.primary_tag
  ),
  ordered_pool AS (
    SELECT
      sub.id,
      sub.uploader_id,
      sub.primary_tag,
      sub.audio_track_id,
      sub.is_under20_creator,
      sub.bucket_label,
      row_number() OVER (
        ORDER BY
          sub.is_seen ASC,
          sub.total_score DESC,
          sub.created_at DESC,
          sub.id ASC
      ) AS rn
    FROM (
      SELECT
        sc.id,
        sc.uploader_id,
        sc.primary_tag,
        sc.audio_track_id,
        sc.is_under20_creator,
        sc.is_seen,
        CASE
          WHEN sc.is_seen THEN 'recycled'
          WHEN sc.is_hidden_audience THEN 'hidden_audience'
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
          + (v_weights.w_local * CASE WHEN sc.is_ghana_local THEN 1.0::real ELSE 0.0::real END)
          + sc.pos_correction
          + CASE
              WHEN v_can_personalise
              THEN (((hashtext(v_session || ':' || sc.id::text) & 2147483647)::real / 2147483647.0) - 0.5) * 0.08
              ELSE 0.0
            END
        )::real AS total_score,
        sc.created_at
      FROM scored_candidates sc
    ) sub
    ORDER BY rn ASC
  )
  SELECT
    coalesce(array_agg(op.id ORDER BY op.rn ASC), '{}'::uuid[]),
    coalesce(array_agg(op.uploader_id ORDER BY op.rn ASC), '{}'::uuid[]),
    coalesce(array_agg(op.primary_tag ORDER BY op.rn ASC), '{}'::text[]),
    coalesce(array_agg(op.audio_track_id ORDER BY op.rn ASC), '{}'::text[]),
    coalesce(array_agg(op.is_under20_creator ORDER BY op.rn ASC), '{}'::boolean[]),
    coalesce(array_agg(op.bucket_label ORDER BY op.rn ASC), '{}'::text[])
  INTO c_ids, c_creators, c_ptags, c_audios, c_under20, c_buckets
  FROM ordered_pool op;

  v_cand_count := coalesce(cardinality(c_ids), 0);
  IF v_cand_count = 0 THEN
    RETURN;
  END IF;

  c_used := ARRAY(SELECT false FROM generate_series(1, v_cand_count));
  v_hist_len := coalesce(cardinality(h_creators), 0);

  FOR v_slot IN 1..v_limit LOOP
    v_pos_in_10 := ((v_slot - 1) % 10) + 1;
    IF v_pos_in_10 = 1 THEN
      v_under20_in_window := 0;
    END IF;

    v_chosen := 0;
    v_win_start := greatest(1, v_hist_len - 4);

    IF v_under20_in_window = 0 AND v_pos_in_10 IN (5, 10) THEN
      FOR v_k IN 1..v_cand_count LOOP
        IF NOT c_used[v_k] AND c_under20[v_k] THEN
          v_violates := false;
          IF v_hist_len >= 1 THEN
            FOR v_w IN v_win_start..v_hist_len LOOP
              IF (c_creators[v_k] IS NOT NULL AND h_creators[v_w] IS NOT NULL AND c_creators[v_k] = h_creators[v_w])
                 OR (c_ptags[v_k] IS NOT NULL AND h_ptags[v_w] IS NOT NULL AND c_ptags[v_k] = h_ptags[v_w])
                 OR (c_audios[v_k] IS NOT NULL AND h_audios[v_w] IS NOT NULL AND c_audios[v_k] = h_audios[v_w]) THEN
                v_violates := true;
                EXIT;
              END IF;
            END LOOP;
          END IF;

          IF NOT v_violates THEN
            v_chosen := v_k;
            EXIT;
          END IF;
        END IF;
      END LOOP;

      IF v_chosen = 0 AND v_pos_in_10 = 10 THEN
        FOR v_k IN 1..v_cand_count LOOP
          IF NOT c_used[v_k] AND c_under20[v_k] THEN
            v_violates := false;
            IF v_hist_len >= 1 THEN
              FOR v_w IN v_win_start..v_hist_len LOOP
                IF c_creators[v_k] IS NOT NULL AND h_creators[v_w] IS NOT NULL AND c_creators[v_k] = h_creators[v_w] THEN
                  v_violates := true;
                  EXIT;
                END IF;
              END LOOP;
            END IF;

            IF NOT v_violates THEN
              v_chosen := v_k;
              EXIT;
            END IF;
          END IF;
        END LOOP;
      END IF;
    END IF;

    IF v_chosen = 0 THEN
      FOR v_k IN 1..v_cand_count LOOP
        IF NOT c_used[v_k] THEN
          v_violates := false;
          IF v_hist_len >= 1 THEN
            FOR v_w IN v_win_start..v_hist_len LOOP
              IF (c_creators[v_k] IS NOT NULL AND h_creators[v_w] IS NOT NULL AND c_creators[v_k] = h_creators[v_w])
                 OR (c_ptags[v_k] IS NOT NULL AND h_ptags[v_w] IS NOT NULL AND c_ptags[v_k] = h_ptags[v_w])
                 OR (c_audios[v_k] IS NOT NULL AND h_audios[v_w] IS NOT NULL AND c_audios[v_k] = h_audios[v_w]) THEN
                v_violates := true;
                EXIT;
              END IF;
            END LOOP;
          END IF;

          IF NOT v_violates THEN
            v_chosen := v_k;
            EXIT;
          END IF;
        END IF;
      END LOOP;
    END IF;

    IF v_chosen = 0 THEN
      IF v_batch_len = 0 THEN
        v_chosen := 1;
      ELSE
        EXIT;
      END IF;
    END IF;

    c_used[v_chosen] := true;
    v_batch_len := v_batch_len + 1;

    v_ids := array_append(v_ids, c_ids[v_chosen]);
    v_sel_creators := array_append(v_sel_creators, c_creators[v_chosen]);
    v_sel_ptags := array_append(v_sel_ptags, c_ptags[v_chosen]);
    v_sel_audios := array_append(v_sel_audios, c_audios[v_chosen]);
    v_buckets := array_append(
      v_buckets,
      CASE
        WHEN c_under20[v_chosen] AND c_buckets[v_chosen] = 'scored' THEN 'explore_under20'
        ELSE c_buckets[v_chosen]
      END
    );

    IF c_under20[v_chosen] THEN
      v_under20_in_window := v_under20_in_window + 1;
    END IF;

    h_creators := array_append(h_creators, c_creators[v_chosen]);
    h_ptags := array_append(h_ptags, c_ptags[v_chosen]);
    h_audios := array_append(h_audios, c_audios[v_chosen]);
    v_hist_len := v_hist_len + 1;
  END LOOP;

  IF v_batch_len = 0 THEN
    RETURN;
  END IF;

  v_pos_rand := ARRAY(SELECT g FROM generate_series(1, v_batch_len) AS g);
  v_was_rand := ARRAY(SELECT false FROM generate_series(1, v_batch_len));

  IF v_batch_len >= 2 THEN
    FOR v_idx IN 1..v_batch_len LOOP
      IF random() < 0.10 THEN
        v_swap_idx := 1 + floor(random() * (v_batch_len - 1))::integer;
        IF v_swap_idx >= v_idx THEN
          v_swap_idx := v_swap_idx + 1;
        END IF;

        v_swap_ok := true;
        FOR v_other IN 1..v_batch_len LOOP
          IF v_other <> v_idx AND v_other <> v_swap_idx THEN
            IF abs(v_pos_rand[v_swap_idx] - v_pos_rand[v_other]) <= 5 THEN
              IF (v_sel_creators[v_idx] IS NOT NULL AND v_sel_creators[v_idx] = v_sel_creators[v_other])
                 OR (v_sel_ptags[v_idx] IS NOT NULL AND v_sel_ptags[v_idx] = v_sel_ptags[v_other])
                 OR (v_sel_audios[v_idx] IS NOT NULL AND v_sel_audios[v_idx] = v_sel_audios[v_other]) THEN
                v_swap_ok := false;
                EXIT;
              END IF;
            END IF;
            IF abs(v_pos_rand[v_idx] - v_pos_rand[v_other]) <= 5 THEN
              IF (v_sel_creators[v_swap_idx] IS NOT NULL AND v_sel_creators[v_swap_idx] = v_sel_creators[v_other])
                 OR (v_sel_ptags[v_swap_idx] IS NOT NULL AND v_sel_ptags[v_swap_idx] = v_sel_ptags[v_other])
                 OR (v_sel_audios[v_swap_idx] IS NOT NULL AND v_sel_audios[v_swap_idx] = v_sel_audios[v_other]) THEN
                v_swap_ok := false;
                EXIT;
              END IF;
            END IF;
          END IF;
        END LOOP;

        IF v_swap_ok THEN
          v_tmp_pos := v_pos_rand[v_idx];
          v_pos_rand[v_idx] := v_pos_rand[v_swap_idx];
          v_pos_rand[v_swap_idx] := v_tmp_pos;

          v_was_rand[v_idx] := true;
          v_was_rand[v_swap_idx] := true;
        END IF;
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
    coalesce(p.tips_enabled, false) AS uploader_tips_enabled,
    v.is_active,
    v.status::text AS status,
    v.visibility::text AS visibility,
    coalesce(v.comments_enabled, true) AS comments_enabled,
    v.pinned_comment_id,
    v.hls_master_url,
    v.category,
    coalesce(v.tags, '{}'::text[]) AS tags,
    v.audio_track_id,
    v.audio_title,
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

-- ============================================================================
-- 5. Fix Creator Studio windowed KPI aggregation & clamp completion rates
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_creator_studio_overview(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since timestamptz := now() - make_interval(days => v_days);
  v_followers bigint := 0;
  v_tips_net bigint := 0;
  v_tips_count bigint := 0;
  v_summary jsonb;
  v_videos jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT count(*)::bigint INTO v_followers
  FROM public.follows
  WHERE following_id = v_uid;

  SELECT
    coalesce(sum(net_amount_pesewas), 0)::bigint,
    count(*)::bigint
  INTO v_tips_net, v_tips_count
  FROM public.creator_tips
  WHERE creator_id = v_uid
    AND created_at >= v_since;

  WITH my_videos AS (
    SELECT
      v.id,
      v.title,
      v.thumbnail_url,
      v.status,
      v.visibility,
      v.is_active,
      v.comments_enabled,
      v.pinned_comment_id,
      v.audio_track_id,
      v.audio_title,
      v.duration_seconds,
      v.created_at,
      coalesce(vs.impressions, v.view_count::bigint, 0) AS impressions,
      coalesce(v.view_count, 0)::bigint AS views,
      coalesce(vs.completes, 0)::bigint AS completes,
      coalesce(vs.skips, 0)::bigint AS skips,
      coalesce(vs.likes, v.like_count::bigint, 0) AS likes,
      coalesce(vs.saves, 0)::bigint AS saves,
      coalesce(vs.sends, v.share_count::bigint, 0) AS shares,
      coalesce(v.comment_count, 0)::bigint AS comments,
      vs.median_first_frame_ms
    FROM public.videos v
    LEFT JOIN public.video_stats vs ON vs.video_id = v.id
    WHERE v.uploader_id = v_uid
  ),
  window_served AS (
    SELECT
      fs.video_id,
      count(*)::bigint AS w_impressions,
      count(*) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS w_completes,
      count(*) FILTER (WHERE fs.outcome = 'send' OR fs.did_send)::bigint AS w_sends
    FROM public.feed_served fs
    JOIN my_videos mv ON mv.id = fs.video_id
    WHERE fs.served_at >= v_since
    GROUP BY fs.video_id
  ),
  window_views AS (
    SELECT vv.video_id, count(*)::bigint AS w_views
    FROM public.video_views vv
    JOIN my_videos mv ON mv.id = vv.video_id
    WHERE vv.viewed_at >= v_since
    GROUP BY vv.video_id
  ),
  window_likes AS (
    SELECT l.video_id, count(*)::bigint AS w_likes
    FROM public.likes l
    JOIN my_videos mv ON mv.id = l.video_id
    WHERE l.created_at >= v_since
    GROUP BY l.video_id
  ),
  window_saves AS (
    SELECT sv.video_id, count(*)::bigint AS w_saves
    FROM public.saved_videos sv
    JOIN my_videos mv ON mv.id = sv.video_id
    WHERE sv.created_at >= v_since
    GROUP BY sv.video_id
  ),
  window_comments AS (
    SELECT c.video_id, count(*)::bigint AS w_comments
    FROM public.comments c
    JOIN my_videos mv ON mv.id = c.video_id
    WHERE c.created_at >= v_since
    GROUP BY c.video_id
  ),
  windowed_per_video AS (
    SELECT
      mv.id,
      greatest(coalesce(ws.w_impressions, 0), CASE WHEN mv.created_at >= v_since THEN mv.impressions ELSE 0 END)::bigint AS impressions,
      greatest(coalesce(wv.w_views, 0), CASE WHEN mv.created_at >= v_since THEN mv.views ELSE 0 END)::bigint AS views,
      greatest(coalesce(ws.w_completes, 0), CASE WHEN mv.created_at >= v_since THEN mv.completes ELSE 0 END)::bigint AS completes,
      greatest(coalesce(wl.w_likes, 0), CASE WHEN mv.created_at >= v_since THEN mv.likes ELSE 0 END)::bigint AS likes,
      greatest(coalesce(wsv.w_saves, 0), CASE WHEN mv.created_at >= v_since THEN mv.saves ELSE 0 END)::bigint AS saves,
      greatest(coalesce(ws.w_sends, 0), CASE WHEN mv.created_at >= v_since THEN mv.shares ELSE 0 END)::bigint AS shares,
      greatest(coalesce(wc.w_comments, 0), CASE WHEN mv.created_at >= v_since THEN mv.comments ELSE 0 END)::bigint AS comments
    FROM my_videos mv
    LEFT JOIN window_served ws ON ws.video_id = mv.id
    LEFT JOIN window_views wv ON wv.video_id = mv.id
    LEFT JOIN window_likes wl ON wl.video_id = mv.id
    LEFT JOIN window_saves wsv ON wsv.video_id = mv.id
    LEFT JOIN window_comments wc ON wc.video_id = mv.id
  )
  SELECT
    jsonb_build_object(
      'days', v_days,
      'video_count', (SELECT count(*) FROM my_videos),
      'followers', v_followers,
      'impressions', coalesce(sum(wpv.impressions), 0),
      'views', coalesce(sum(wpv.views), 0),
      'completes', coalesce(sum(wpv.completes), 0),
      'avg_completion_rate', CASE
        WHEN coalesce(sum(wpv.impressions), 0) > 0
        THEN least(1.0, round((coalesce(sum(wpv.completes), 0)::numeric / sum(wpv.impressions)::numeric), 4))
        ELSE 0
      END,
      'likes', coalesce(sum(wpv.likes), 0),
      'saves', coalesce(sum(wpv.saves), 0),
      'shares', coalesce(sum(wpv.shares), 0),
      'comments', coalesce(sum(wpv.comments), 0),
      'tips_net_pesewas', v_tips_net,
      'tips_count', v_tips_count,
      'small_creator_boost_active', ((SELECT coalesce(sum(views), 0) FROM my_videos) < 20)
    ),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', mv2.id,
            'title', mv2.title,
            'thumbnail_url', mv2.thumbnail_url,
            'status', mv2.status,
            'visibility', mv2.visibility,
            'is_active', mv2.is_active,
            'comments_enabled', mv2.comments_enabled,
            'created_at', mv2.created_at,
            'impressions', mv2.impressions,
            'views', mv2.views,
            'completes', mv2.completes,
            'completion_rate', CASE
              WHEN mv2.impressions > 0 THEN least(1.0, round((mv2.completes::numeric / mv2.impressions::numeric), 4))
              ELSE 0
            END,
            'likes', mv2.likes,
            'saves', mv2.saves,
            'shares', mv2.shares,
            'comments', mv2.comments,
            'median_first_frame_ms', mv2.median_first_frame_ms,
            'hidden_audience_eligible', (mv2.views < 50)
          )
          ORDER BY mv2.created_at DESC
        )
        FROM my_videos mv2
      ),
      '[]'::jsonb
    )
  INTO v_summary, v_videos
  FROM windowed_per_video wpv;

  RETURN jsonb_build_object(
    'summary', coalesce(v_summary, '{}'::jsonb),
    'videos', coalesce(v_videos, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_creator_studio_overview(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_creator_studio_overview(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_creator_video_insights(p_video_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row record;
  v_creator_views bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    v.id,
    v.title,
    v.uploader_id,
    v.view_count,
    v.like_count,
    v.comment_count,
    v.share_count,
    coalesce(vs.impressions, v.view_count::bigint, 0) AS impressions,
    coalesce(vs.completes, 0)::bigint AS completes,
    coalesce(vs.skips, 0)::bigint AS skips,
    coalesce(vs.saves, 0)::bigint AS saves,
    coalesce(vs.sends, v.share_count::bigint, 0) AS sends,
    vs.median_first_frame_ms
  INTO v_row
  FROM public.videos v
  LEFT JOIN public.video_stats vs ON vs.video_id = v.id
  WHERE v.id = p_video_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Video not found';
  END IF;

  IF v_row.uploader_id IS DISTINCT FROM v_uid AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.role IN ('admin', 'moderator')
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT coalesce(sum(view_count), 0)::bigint INTO v_creator_views
  FROM public.videos
  WHERE uploader_id = v_row.uploader_id;

  RETURN jsonb_build_object(
    'video_id', v_row.id,
    'impressions', v_row.impressions,
    'views', v_row.view_count,
    'completes', v_row.completes,
    'skips', v_row.skips,
    'completion_rate', CASE
      WHEN v_row.impressions > 0 THEN least(1.0, round((v_row.completes::numeric / v_row.impressions::numeric), 4))
      ELSE 0
    END,
    'likes', v_row.like_count,
    'saves', v_row.saves,
    'shares', v_row.sends,
    'comments', v_row.comment_count,
    'median_first_frame_ms', v_row.median_first_frame_ms,
    'small_creator_boost_active', (v_creator_views < 20),
    'hidden_audience_eligible', (v_row.view_count < 50)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_creator_video_insights(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_creator_video_insights(uuid) TO authenticated;
