/*
# Phase 5 — Feed Evaluation: Version Tracking & Read-Only feed_diagnostics

## Purpose
Eliminates blind "vibes-based" weight tuning by:
1. Guaranteeing `weights_version` is recorded and indexed on every `public.feed_served`
   row so historical outcomes are always attributable to the exact `feed_weights.version`
   active when the impression was served.
2. Providing a strictly read-only (`STABLE`) `public.feed_diagnostics` function for
   operators/admins that reports:
   - Per-tag exposures, completion rates, skip rates, `>=10` disinterest activation,
     and median first-frame render latency (`first_frame_ms`).
   - Leave-one-out ablation analysis for all 9 weight terms (`w_complete`, `w_like`,
     `w_send`, `w_skip_penalty`, `w_interest`, `w_fresh`, `w_similarity`, `w_explore`,
     `w_local`): mean/max contribution, how many top-10 items change when that term is
     zeroed, and mean rank shift across top-30 candidates.
   - Per-`weights_version` outcome comparison and randomised-position bias readiness.
*/

-- ============================================================================
-- 1. Ensure weights_version is present and indexed on public.feed_served
-- ============================================================================
ALTER TABLE public.feed_served
  ADD COLUMN IF NOT EXISTS weights_version integer NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_feed_served_weights_version
  ON public.feed_served (weights_version, served_at DESC);

-- ============================================================================
-- 2. Read-only diagnostics RPC: public.feed_diagnostics
--    Strictly STABLE (zero writes). Callable by service_role and platform
--    admins/moderators; revoked from PUBLIC and anon.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.feed_diagnostics(
  p_session_id text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_caller_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_is_authorized boolean := false;
  v_weights public.feed_weights%ROWTYPE;
  v_weights_found boolean := false;
  v_session text := nullif(trim(p_session_id), '');
  v_viewer uuid := p_user_id;

  v_tag_report jsonb;
  v_term_effects jsonb;
  v_version_report jsonb;
  v_position_report jsonb;
BEGIN
  -- Enforce admin / moderator / service_role / postgres superuser access
  IF v_caller_role IN ('service_role', 'postgres') THEN
    v_is_authorized := true;
  ELSIF auth.uid() IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    ) INTO v_is_authorized;
  END IF;

  IF NOT v_is_authorized THEN
    RAISE EXCEPTION 'Insufficient privileges to run feed_diagnostics';
  END IF;

  -- 1. Load active weights row (or code default v0 if missing)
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
  END IF;

  -- 2. Per-tag completion, skip, disinterest status, and 3G first-frame latency
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'tag', tr.tag,
        'exposures', tr.exposures,
        'completes', tr.completes,
        'completion_rate', round(tr.completion_rate::numeric, 4),
        'skips', tr.skips,
        'skip_rate', round(tr.skip_rate::numeric, 4),
        'disinterest_active', (tr.exposures >= 10),
        'median_first_frame_ms', tr.median_first_frame_ms
      )
      ORDER BY tr.exposures DESC, tr.tag ASC
    ),
    '[]'::jsonb
  )
  INTO v_tag_report
  FROM (
    SELECT
      lower(trim(tag_elem)) AS tag,
      count(fs.id)::bigint AS exposures,
      count(fs.id) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS completes,
      CASE
        WHEN count(fs.id) > 0
        THEN (count(fs.id) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete))::real / count(fs.id)::real
        ELSE 0.0::real
      END AS completion_rate,
      count(fs.id) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip)::bigint AS skips,
      CASE
        WHEN count(fs.id) > 0
        THEN (count(fs.id) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip))::real / count(fs.id)::real
        ELSE 0.0::real
      END AS skip_rate,
      (
        percentile_cont(0.5) WITHIN GROUP (ORDER BY fs.first_frame_ms)
          FILTER (WHERE fs.first_frame_ms IS NOT NULL)
      )::integer AS median_first_frame_ms
    FROM public.feed_served fs
    JOIN public.videos v ON v.id = fs.video_id
    CROSS JOIN LATERAL unnest(v.tags) AS tag_elem
    WHERE trim(tag_elem) <> ''
    GROUP BY lower(trim(tag_elem))
    LIMIT 100
  ) tr;

  -- 3. Leave-one-out ablation of each weight term on current candidate ordering
  WITH creator_totals AS MATERIALIZED (
    SELECT
      v.uploader_id,
      coalesce(sum(v.view_count), 0)::bigint AS creator_total_views
    FROM public.videos v
    WHERE v.uploader_id IS NOT NULL
      AND v.is_active = true
      AND v.status = 'published'
      AND v.reviewed_at IS NOT NULL
    GROUP BY v.uploader_id
  ),
  candidate_pool AS MATERIALIZED (
    SELECT v.id
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status = 'published'
      AND v.reviewed_at IS NOT NULL
      AND v.visibility IN ('public', 'age_restricted')
      AND v.created_at >= now() - interval '90 days'
    ORDER BY v.trending_score DESC, v.created_at DESC
    LIMIT 200
  ),
  candidate_served AS MATERIALIZED (
    SELECT
      fs.video_id,
      count(*)::bigint AS served_impressions,
      count(*) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS served_completes,
      count(*) FILTER (WHERE fs.outcome = 'like' OR fs.did_like)::bigint AS served_likes,
      count(*) FILTER (WHERE fs.outcome = 'save' OR fs.did_save)::bigint AS served_saves,
      count(*) FILTER (WHERE fs.outcome = 'send' OR fs.did_send)::bigint AS served_sends
    FROM candidate_pool cp
    JOIN public.feed_served fs ON fs.video_id = cp.id
    GROUP BY fs.video_id
  ),
  viewer_events AS MATERIALIZED (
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
    WHERE (v_session IS NOT NULL OR v_viewer IS NOT NULL)
      AND (
        (v_viewer IS NOT NULL AND fs.user_id = v_viewer)
        OR (v_session IS NOT NULL AND fs.session_id = v_session)
      )
      AND trim(tag_elem) <> ''
  ),
  tag_disinterest AS MATERIALIZED (
    SELECT
      coalesce(vd.tag, gd.tag) AS tag,
      coalesce(vd.skip_rate, 0.5 * gd.skip_rate)::real AS skip_rate
    FROM (
      SELECT
        ve.tag,
        (count(*) FILTER (WHERE ve.did_skip OR ve.outcome = 'skip'))::real / count(*)::real AS skip_rate
      FROM viewer_events ve
      GROUP BY ve.tag
      HAVING count(*) >= 10
    ) vd
    FULL OUTER JOIN (
      SELECT ts.tag, ts.skip_rate
      FROM public.tag_stats ts
      WHERE ts.exposures >= 10
    ) gd ON gd.tag = vd.tag
  ),
  tag_interest AS MATERIALIZED (
    SELECT
      ve.tag,
      (
        0.50 * least(sum(ve.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - ve.served_at)) / 60.0, 0.0) / 30.0)), 4.0)
        + 0.30 * least(sum(ve.pos_weight * exp(-0.693147 * greatest(extract(epoch FROM (now() - ve.served_at)) / 86400.0, 0.0) / 7.0)), 6.0)
        + 0.20 * least(ln(1.0 + sum(ve.pos_weight)), 4.0)
      )::real AS tag_affinity
    FROM viewer_events ve
    WHERE ve.pos_weight > 0
    GROUP BY ve.tag
  ),
  raw_cands AS MATERIALIZED (
    SELECT
      v.id,
      v.uploader_id,
      v.created_at,
      v.view_count,
      coalesce(v.tags, '{}'::text[]) AS tags,
      nullif(lower(trim(v.tags[1])), '') AS primary_tag,
      CASE
        WHEN coalesce(v.duration_seconds, 0) <= 15 THEN 'xs_0_15'
        WHEN v.duration_seconds <= 45 THEN 'sm_16_45'
        WHEN v.duration_seconds <= 120 THEN 'md_46_120'
        ELSE 'lg_121_plus'
      END AS duration_bucket,
      greatest(coalesce(cs.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint) AS impressions,
      (
        (greatest(coalesce(cs.served_completes, 0), v.completion_count::bigint)::real + 1.05)
        / (greatest(coalesce(cs.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 3.0)
      )::real AS raw_p_complete,
      (
        (greatest(coalesce(cs.served_likes, 0), v.like_count::bigint)::real + 0.40)
        / (greatest(coalesce(cs.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 5.0)
      )::real AS p_like,
      (
        ((greatest(coalesce(cs.served_sends, 0), v.share_count::bigint)::real + 0.6 * greatest(coalesce(cs.served_saves, 0), v.save_count::bigint)::real) + 0.15)
        / (greatest(coalesce(cs.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint)::real + 5.0)
      )::real AS p_send,
      (
        upper(coalesce(trim(prof.country_code), '')) = 'GH'
        OR (
          prof.country_code IS NULL
          AND coalesce(v.tags, '{}'::text[]) && ARRAY['ghana', 'accra', 'kumasi', 'tema', 'tamale', 'takoradi', 'cape_coast']::text[]
        )
      ) AS is_ghana_local
    FROM candidate_pool cp
    JOIN public.videos v ON v.id = cp.id
    LEFT JOIN candidate_served cs ON cs.video_id = v.id
    LEFT JOIN public.profiles prof ON prof.id = v.uploader_id
  ),
  bucket_medians AS MATERIALIZED (
    SELECT
      rc.duration_bucket,
      greatest(0.05::real, (percentile_cont(0.5) WITHIN GROUP (ORDER BY rc.raw_p_complete))::real) AS median_p_complete
    FROM raw_cands rc
    GROUP BY rc.duration_bucket
  ),
  primary_tag_deciles AS MATERIALIZED (
    SELECT
      rc.primary_tag,
      (percentile_cont(0.90) WITHIN GROUP (ORDER BY rc.raw_p_complete))::real AS p90_p_complete
    FROM raw_cands rc
    WHERE rc.primary_tag IS NOT NULL
    GROUP BY rc.primary_tag
  ),
  term_matrix AS MATERIALIZED (
    SELECT
      rc.id,
      rc.created_at,
      (v_weights.w_complete * least(3.0::real, rc.raw_p_complete / bm.median_p_complete))::real AS t_complete,
      (v_weights.w_like * rc.p_like)::real AS t_like,
      (v_weights.w_send * rc.p_send)::real AS t_send,
      (-1.0 * v_weights.w_skip_penalty * coalesce(
        (SELECT max(td.skip_rate) FROM unnest(rc.tags) AS ct JOIN tag_disinterest td ON td.tag = lower(trim(ct))),
        0.0::real
      ))::real AS t_skip_penalty,
      (v_weights.w_interest * coalesce(
        (SELECT max(ti.tag_affinity) FROM unnest(rc.tags) AS ct JOIN tag_interest ti ON ti.tag = lower(trim(ct))),
        0.0::real
      ))::real AS t_interest,
      (v_weights.w_fresh * exp(-greatest(extract(epoch FROM (now() - rc.created_at)) / 3600.0, 0.0) / 72.0))::real AS t_fresh,
      (v_weights.w_similarity * CASE
        WHEN v_viewer IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.follows f WHERE f.follower_id = v_viewer AND f.following_id = rc.uploader_id
        ) THEN 1.0::real
        ELSE 0.0::real
      END)::real AS t_similarity,
      (v_weights.w_explore * greatest(
        CASE WHEN rc.view_count < 50 AND ptd.p90_p_complete IS NOT NULL AND rc.raw_p_complete >= ptd.p90_p_complete THEN 1.0::real ELSE 0.0::real END,
        CASE WHEN rc.impressions < 50 AND rc.created_at > now() - interval '48 hours' THEN (1.0 - (rc.impressions::real / 50.0))::real ELSE 0.0::real END
      ))::real AS t_explore,
      (v_weights.w_local * CASE WHEN rc.is_ghana_local THEN 1.0::real ELSE 0.0::real END)::real AS t_local
    FROM raw_cands rc
    JOIN bucket_medians bm ON bm.duration_bucket = rc.duration_bucket
    LEFT JOIN primary_tag_deciles ptd ON ptd.primary_tag = rc.primary_tag
  ),
  scored_with_total AS MATERIALIZED (
    SELECT
      tm.*,
      (
        tm.t_complete + tm.t_like + tm.t_send + tm.t_skip_penalty
        + tm.t_interest + tm.t_fresh + tm.t_similarity + tm.t_explore + tm.t_local
      )::real AS full_score,
      row_number() OVER (
        ORDER BY (
          tm.t_complete + tm.t_like + tm.t_send + tm.t_skip_penalty
          + tm.t_interest + tm.t_fresh + tm.t_similarity + tm.t_explore + tm.t_local
        ) DESC, tm.created_at DESC, tm.id ASC
      ) AS baseline_rank
    FROM term_matrix tm
  ),
  terms_unpivoted AS (
    SELECT
      term_def.term_name,
      term_def.weight_val,
      swt.id,
      swt.baseline_rank,
      swt.created_at,
      CASE term_def.term_name
        WHEN 'w_complete' THEN swt.t_complete
        WHEN 'w_like' THEN swt.t_like
        WHEN 'w_send' THEN swt.t_send
        WHEN 'w_skip_penalty' THEN swt.t_skip_penalty
        WHEN 'w_interest' THEN swt.t_interest
        WHEN 'w_fresh' THEN swt.t_fresh
        WHEN 'w_similarity' THEN swt.t_similarity
        WHEN 'w_explore' THEN swt.t_explore
        WHEN 'w_local' THEN swt.t_local
      END AS term_val,
      swt.full_score
    FROM scored_with_total swt
    CROSS JOIN (
      VALUES
        ('w_complete', v_weights.w_complete),
        ('w_like', v_weights.w_like),
        ('w_send', v_weights.w_send),
        ('w_skip_penalty', v_weights.w_skip_penalty),
        ('w_interest', v_weights.w_interest),
        ('w_fresh', v_weights.w_fresh),
        ('w_similarity', v_weights.w_similarity),
        ('w_explore', v_weights.w_explore),
        ('w_local', v_weights.w_local)
    ) AS term_def(term_name, weight_val)
  ),
  ablated_ranks AS (
    SELECT
      tu.term_name,
      tu.weight_val,
      tu.baseline_rank,
      tu.term_val,
      row_number() OVER (
        PARTITION BY tu.term_name
        ORDER BY (tu.full_score - tu.term_val) DESC, tu.created_at DESC, tu.id ASC
      ) AS ablated_rank
    FROM terms_unpivoted tu
  ),
  term_summary AS (
    SELECT
      ar.term_name,
      max(ar.weight_val)::real AS weight_val,
      coalesce(avg(ar.term_val), 0.0)::real AS mean_contribution,
      coalesce(max(abs(ar.term_val)), 0.0)::real AS max_abs_contribution,
      -- How many baseline top-10 videos drop out of top-10 when this term is zeroed
      count(*) FILTER (WHERE ar.baseline_rank <= 10 AND ar.ablated_rank > 10)::integer AS top10_churn_when_zeroed,
      coalesce(
        avg(abs(ar.baseline_rank - ar.ablated_rank)::real) FILTER (WHERE ar.baseline_rank <= 30),
        0.0
      )::real AS mean_top30_rank_shift
    FROM ablated_ranks ar
    GROUP BY ar.term_name
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'term', ts.term_name,
        'weight', round(ts.weight_val::numeric, 4),
        'mean_contribution', round(ts.mean_contribution::numeric, 4),
        'max_abs_contribution', round(ts.max_abs_contribution::numeric, 4),
        'top10_churn_when_zeroed', ts.top10_churn_when_zeroed,
        'mean_top30_rank_shift', round(ts.mean_top30_rank_shift::numeric, 2)
      )
      ORDER BY ts.mean_top30_rank_shift DESC, ts.max_abs_contribution DESC
    ),
    '[]'::jsonb
  )
  INTO v_term_effects
  FROM term_summary ts;

  -- 4. Per-weights_version outcome summary from feed_served
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'weights_version', vs.weights_version,
        'impressions', vs.impressions,
        'completion_rate', round(vs.completion_rate::numeric, 4),
        'skip_rate', round(vs.skip_rate::numeric, 4)
      )
      ORDER BY vs.weights_version DESC
    ),
    '[]'::jsonb
  )
  INTO v_version_report
  FROM (
    SELECT
      fs.weights_version,
      count(*)::bigint AS impressions,
      CASE
        WHEN count(*) > 0
        THEN (count(*) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete))::real / count(*)::real
        ELSE 0.0::real
      END AS completion_rate,
      CASE
        WHEN count(*) > 0
        THEN (count(*) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip))::real / count(*)::real
        ELSE 0.0::real
      END AS skip_rate
    FROM public.feed_served fs
    GROUP BY fs.weights_version
  ) vs;

  -- 5. Randomised-position causal evaluation summary
  SELECT jsonb_build_object(
    'randomised_impressions', count(*) FILTER (WHERE fs.was_randomised),
    'randomised_resolved', count(*) FILTER (WHERE fs.was_randomised AND fs.outcome_at IS NOT NULL),
    'debias_correction_active', (count(*) FILTER (WHERE fs.was_randomised AND fs.outcome_at IS NOT NULL) >= 200),
    'top2_randomised_completion_rate', round(coalesce(
      avg(CASE WHEN fs.outcome = 'complete' OR fs.did_complete THEN 1.0 ELSE 0.0 END)
        FILTER (WHERE fs.was_randomised AND fs.outcome_at IS NOT NULL AND fs.position_randomised <= 2),
      0.0
    )::numeric, 4),
    'slot4plus_randomised_completion_rate', round(coalesce(
      avg(CASE WHEN fs.outcome = 'complete' OR fs.did_complete THEN 1.0 ELSE 0.0 END)
        FILTER (WHERE fs.was_randomised AND fs.outcome_at IS NOT NULL AND fs.position_randomised >= 4),
      0.0
    )::numeric, 4)
  )
  INTO v_position_report
  FROM public.feed_served fs;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'active_weights', jsonb_build_object(
      'version', v_weights.version,
      'using_code_fallback', (NOT v_weights_found),
      'w_complete', v_weights.w_complete,
      'w_like', v_weights.w_like,
      'w_send', v_weights.w_send,
      'w_skip_penalty', v_weights.w_skip_penalty,
      'w_interest', v_weights.w_interest,
      'w_fresh', v_weights.w_fresh,
      'w_similarity', v_weights.w_similarity,
      'w_explore', v_weights.w_explore,
      'w_local', v_weights.w_local
    ),
    'term_effects', v_term_effects,
    'tag_rates', v_tag_report,
    'by_weights_version', v_version_report,
    'position_bias', v_position_report
  );
END;
$$;

REVOKE ALL ON FUNCTION public.feed_diagnostics(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.feed_diagnostics(text, uuid) TO authenticated, service_role;
