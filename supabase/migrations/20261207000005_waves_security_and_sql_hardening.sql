/*
# Waves 1–5 SQL Security & Functional Hardening

## Fixes
1. Fix P0 privilege-escalation bypass in `enforce_profile_privileged_fields()`,
   `enforce_video_upload_defaults()`, and `run_automated_content_triage()`:
   - `enforce_profile_privileged_fields` and `enforce_video_upload_defaults` were `SECURITY DEFINER`,
     which switched `current_user` to `postgres`, causing `IF current_user IN ('anon', 'authenticated')`
     to evaluate to `FALSE`. Recreated as `SECURITY INVOKER` backed by `is_current_user_admin()` /
     `is_current_user_moderator()` (`SECURITY DEFINER`), so PostgREST client calls see `current_user`
     = `'anon'|'authenticated'` while internal `SECURITY DEFINER` triggers/RPCs (`increment_view_count`,
     `on_like_feed_signal`, `publish_due_scheduled_videos`, etc.) run unhindered.
2. Upgrade `public.get_feed` to enforce `user_blocks` + `publish_at <= now()` directly inside candidate
   pools AND return Wave 2/3/5 columns (`uploader_is_verified`, `share_mp4_url`, `captions_url`,
   `media_type`, `carousel_images`, `publish_at`), eliminating 3 extra PostgREST round-trips per load
   and preventing JS post-filtering from shrinking pages / prematurely ending infinite scroll.
3. Upgrade `public.get_following_feed` to use a composite `(created_at, id)` cursor so videos sharing
   an identical timestamp across page boundaries are never skipped.
4. Add partial unique index `idx_creator_payout_requests_one_active` to reinforce the advisory lock on
   `creator_payout_requests`, and split `get_creator_studio_overview` tip totals into `tips_net_pesewas`
   (GHS only) and `tips_net_usd_cents` (USD cents only) instead of summing different currencies.
5. Complete `user_blocks` & `publish_at` enforcement in `notify_on_tip`, automatic bidirectional follow
   cleanup via `trg_user_blocks_cleanup_follows`, and `search_public_videos`.
6. Fix `run_automated_content_triage` JWT role guard, eliminate the infinite 50-video re-scan loop via
   `videos.triaged_at`, remove the Ghanaian business-number `whatsapp` regex false positive, and populate
   `video_id`, `reported_user_id`, `category_code`, and `source` so `reports_attach_safety_case` links
   a proper `safety_cases` record.
*/

ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS triaged_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_videos_untriaged_published
  ON public.videos (created_at ASC)
  WHERE status = 'published' AND triaged_at IS NULL AND is_active = true;

-- ============================================================================
-- 1. Privilege-Escalation Fix: Role Helpers + SECURITY INVOKER Triggers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_current_user_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_current_user_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_current_user_admin() TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.is_current_user_moderator()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'moderator')
  );
$$;

REVOKE ALL ON FUNCTION public.is_current_user_moderator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_current_user_moderator() TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.enforce_profile_privileged_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
  v_is_moderator boolean := false;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    v_is_admin := public.is_current_user_admin();
    v_is_moderator := public.is_current_user_moderator();

    IF NOT v_is_admin THEN
      IF TG_OP = 'INSERT' THEN
        NEW.role := 'user';
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.role := OLD.role;
      END IF;
    END IF;

    IF NOT v_is_moderator THEN
      IF TG_OP = 'INSERT' THEN
        NEW.is_banned := false;
        NEW.banned_at := NULL;
        NEW.ban_reason := NULL;
        NEW.is_verified := false;
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.is_banned := OLD.is_banned;
        NEW.banned_at := OLD.banned_at;
        NEW.ban_reason := OLD.ban_reason;
        NEW.is_verified := OLD.is_verified;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_video_upload_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_moderator boolean := false;
  v_is_due boolean := (NEW.publish_at IS NULL OR NEW.publish_at <= now());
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
    v_is_moderator := public.is_current_user_moderator();

    IF NOT v_is_moderator THEN
      IF TG_OP = 'INSERT' THEN
        IF EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_banned = true
        ) THEN
          RAISE EXCEPTION 'Suspended accounts cannot upload content';
        END IF;

        IF NEW.status NOT IN ('published', 'uploaded', 'uploading') THEN
          NEW.status := 'published';
        END IF;
        NEW.is_active := (NEW.visibility <> 'private' AND NEW.status = 'published' AND v_is_due);
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
        NEW.rejection_reason := NULL;
        NEW.triaged_at := NULL;
        NEW.hls_master_url := NULL;
        NEW.share_mp4_url := NULL;
        NEW.view_count := 0;
        NEW.like_count := 0;
        NEW.comment_count := 0;
        NEW.share_count := 0;
        NEW.impression_count := 0;
        NEW.completion_count := 0;
        NEW.skip_count := 0;
        NEW.save_count := 0;
        NEW.quality_score := 0;
        NEW.trending_score := 0;
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.uploader_id := OLD.uploader_id;
        NEW.media_type := OLD.media_type;
        NEW.hls_master_url := OLD.hls_master_url;
        NEW.share_mp4_url := OLD.share_mp4_url;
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
        NEW.triaged_at := OLD.triaged_at;

        IF OLD.status NOT IN ('published', 'ready') THEN
          NEW.status := OLD.status;
          NEW.is_active := false;
        ELSE
          IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('published', 'uploaded') THEN
            NEW.status := OLD.status;
          END IF;
          IF NEW.visibility = 'private' OR NOT v_is_due THEN
            NEW.is_active := false;
          ELSE
            NEW.is_active := (NEW.status IN ('published', 'ready'));
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. Upgrade public.get_feed (Wave 2/3/5 columns + user_blocks + publish_at)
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
  uploader_is_verified boolean,
  is_active boolean,
  status text,
  visibility text,
  comments_enabled boolean,
  pinned_comment_id uuid,
  hls_master_url text,
  share_mp4_url text,
  captions_url text,
  media_type text,
  carousel_images jsonb,
  publish_at timestamptz,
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
  viewer_blocked AS (
    SELECT ub.blocked_id
    FROM public.user_blocks ub
    WHERE v_viewer IS NOT NULL
      AND ub.blocker_id = v_viewer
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
      AND (v.publish_at IS NULL OR v.publish_at <= now())
      AND (v.uploader_id IS NULL OR v.uploader_id NOT IN (SELECT blocked_id FROM viewer_blocked))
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
        AND (v2.publish_at IS NULL OR v2.publish_at <= now())
        AND (v2.uploader_id IS NULL OR v2.uploader_id NOT IN (SELECT blocked_id FROM viewer_blocked))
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
      AND (v.publish_at IS NULL OR v.publish_at <= now())
      AND (v.uploader_id IS NULL OR v.uploader_id NOT IN (SELECT blocked_id FROM viewer_blocked))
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
    coalesce(p.is_verified, false) AS uploader_is_verified,
    v.is_active,
    v.status::text AS status,
    v.visibility::text AS visibility,
    coalesce(v.comments_enabled, true) AS comments_enabled,
    v.pinned_comment_id,
    v.hls_master_url,
    CASE WHEN v.visibility = 'private' THEN NULL ELSE v.share_mp4_url END AS share_mp4_url,
    v.captions_url,
    coalesce(v.media_type, 'video')::text AS media_type,
    v.carousel_images,
    v.publish_at,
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
-- 3. Upgrade public.get_following_feed with Composite (created_at, id) Cursor
-- ============================================================================
DROP FUNCTION IF EXISTS public.get_following_feed(integer, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.get_following_feed(integer, uuid, timestamptz, uuid);

CREATE FUNCTION public.get_following_feed(
  p_limit integer DEFAULT 10,
  p_user_id uuid DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL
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
  uploader_is_verified boolean,
  is_active boolean,
  status text,
  visibility text,
  comments_enabled boolean,
  pinned_comment_id uuid,
  hls_master_url text,
  share_mp4_url text,
  captions_url text,
  media_type text,
  carousel_images jsonb,
  publish_at timestamptz,
  category text,
  tags text[],
  audio_track_id text,
  audio_title text,
  view_count integer,
  like_count integer,
  comment_count integer,
  share_count integer,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer uuid := coalesce(p_user_id, auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 30);
BEGIN
  IF v_viewer IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    v.id,
    v.title,
    v.description,
    v.video_url,
    v.thumbnail_url,
    v.duration_seconds,
    v.uploader_id,
    prof.display_name AS uploader_display_name,
    prof.avatar_url AS uploader_avatar_url,
    coalesce(prof.tips_enabled, false) AS uploader_tips_enabled,
    coalesce(prof.is_verified, false) AS uploader_is_verified,
    v.is_active,
    v.status::text AS status,
    v.visibility::text AS visibility,
    coalesce(v.comments_enabled, true) AS comments_enabled,
    v.pinned_comment_id,
    v.hls_master_url,
    CASE WHEN v.visibility = 'private' THEN NULL ELSE v.share_mp4_url END AS share_mp4_url,
    v.captions_url,
    coalesce(v.media_type, 'video')::text AS media_type,
    v.carousel_images,
    v.publish_at,
    v.category,
    v.tags,
    v.audio_track_id,
    v.audio_title,
    v.view_count,
    v.like_count,
    v.comment_count,
    v.share_count,
    v.created_at
  FROM public.videos v
  JOIN public.follows f
    ON f.following_id = v.uploader_id
   AND f.follower_id = v_viewer
  LEFT JOIN public.profiles prof
    ON prof.id = v.uploader_id
  WHERE v.is_active = true
    AND v.status IN ('published', 'ready')
    AND v.visibility IN ('public', 'age_restricted')
    AND (v.publish_at IS NULL OR v.publish_at <= now())
    AND (
      p_cursor_created_at IS NULL
      OR (
        CASE
          WHEN p_cursor_id IS NULL THEN v.created_at < p_cursor_created_at
          ELSE (v.created_at, v.id) < (p_cursor_created_at, p_cursor_id)
        END
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks ub
      WHERE ub.blocker_id = v_viewer
        AND ub.blocked_id = v.uploader_id
    )
  ORDER BY v.created_at DESC, v.id DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.get_following_feed(integer, uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_following_feed(integer, uuid, timestamptz, uuid) TO service_role;

-- ============================================================================
-- 4. Payout Concurrency Constraint & Separate Currencies in Studio Overview
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_payout_requests_one_active
  ON public.creator_payout_requests (creator_id)
  WHERE status IN ('pending', 'processing');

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
  v_tips_net_ghs bigint := 0;
  v_tips_net_usd_cents bigint := 0;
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
    coalesce(sum(net_amount_pesewas) FILTER (WHERE upper(currency) = 'GHS'), 0)::bigint,
    coalesce(sum(net_amount_pesewas) FILTER (WHERE upper(currency) = 'USD'), 0)::bigint,
    count(*)::bigint
  INTO v_tips_net_ghs, v_tips_net_usd_cents, v_tips_count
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
      'tips_net_pesewas', v_tips_net_ghs,
      'tips_net_usd_cents', v_tips_net_usd_cents,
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

-- ============================================================================
-- 5. Complete user_blocks & publish_at Enforcement in DB
-- ============================================================================
CREATE OR REPLACE FUNCTION public.notify_on_tip()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount_label text;
BEGIN
  IF NEW.creator_id IS NOT NULL
     AND NEW.creator_id IS DISTINCT FROM NEW.tipper_id
     AND NOT EXISTS (
       SELECT 1 FROM public.user_blocks ub
       WHERE ub.blocker_id = NEW.creator_id
         AND ub.blocked_id = NEW.tipper_id
     ) THEN
    v_amount_label := CASE
      WHEN upper(NEW.currency) = 'USD'
      THEN '$' || to_char(NEW.gross_amount_pesewas / 100.0, 'FM999990.00')
      ELSE 'GHS ' || to_char(NEW.gross_amount_pesewas / 100.0, 'FM999990.00')
    END;

    INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, preview_text)
    VALUES (
      NEW.creator_id,
      NEW.tipper_id,
      'tip',
      NEW.video_id,
      left(
        'Dashed you ' || v_amount_label || CASE WHEN nullif(trim(NEW.message), '') IS NOT NULL THEN ': ' || trim(NEW.message) ELSE '' END,
        160
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_tip() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cleanup_follows_on_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND following_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND following_id = NEW.blocker_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_follows_on_block() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_user_blocks_cleanup_follows ON public.user_blocks;
CREATE TRIGGER trg_user_blocks_cleanup_follows
  AFTER INSERT ON public.user_blocks
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_follows_on_block();

CREATE OR REPLACE FUNCTION public.search_public_videos(
  search_query text,
  result_limit integer DEFAULT 30
)
RETURNS TABLE(id uuid, relevance real)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH query AS (
    SELECT websearch_to_tsquery('simple', nullif(trim(search_query), '')) AS tsq
  )
  SELECT v.id, ts_rank_cd(v.search_document, query.tsq) AS relevance
  FROM public.videos v, query
  WHERE query.tsq IS NOT NULL
    AND numnode(query.tsq) > 0
    AND v.search_document @@ query.tsq
    AND v.is_active = true
    AND v.status IN ('published', 'ready')
    AND v.visibility IN ('public', 'age_restricted')
    AND (v.publish_at IS NULL OR v.publish_at <= now())
    AND (
      auth.uid() IS NULL
      OR v.uploader_id IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.user_blocks ub
        WHERE ub.blocker_id = auth.uid()
          AND ub.blocked_id = v.uploader_id
      )
    )
  ORDER BY relevance DESC, v.created_at DESC
  LIMIT least(greatest(coalesce(result_limit, 30), 1), 50);
$function$;

-- ============================================================================
-- 6. Fix Automated Content Triage (JWT Guard, No Loop, Proper Case/Report)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.run_automated_content_triage(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_scanned integer := 0;
  v_auto_approved integer := 0;
  v_flagged integer := 0;
  v_text text;
  v_is_flagged boolean;
  v_category text;
  rec record;
BEGIN
  IF v_jwt_role IN ('anon', 'authenticated') AND NOT public.is_current_user_moderator() THEN
    RAISE EXCEPTION 'Moderator or service_role permissions required';
  END IF;

  FOR rec IN
    SELECT
      v.id,
      v.title,
      v.description,
      v.uploader_id,
      coalesce(p.is_verified, false) AS creator_verified,
      coalesce(p.is_banned, false) AS creator_banned
    FROM public.videos v
    LEFT JOIN public.profiles p ON p.id = v.uploader_id
    WHERE v.status = 'published'
      AND v.triaged_at IS NULL
      AND v.is_active = true
      AND (v.publish_at IS NULL OR v.publish_at <= now())
    ORDER BY v.created_at ASC
    LIMIT v_limit
  LOOP
    v_scanned := v_scanned + 1;
    v_text := lower(coalesce(rec.title, '') || ' ' || coalesce(rec.description, ''));
    v_is_flagged := rec.creator_banned
      OR (v_text ~ '(telegram\.me/|t\.me/|double\s+your\s+money|crypto\s+giveaway|csam|non-consensual)');

    IF v_is_flagged THEN
      v_category := CASE
        WHEN v_text ~ '(csam)' THEN 'child_safety'
        WHEN v_text ~ '(non-consensual)' THEN 'non_consensual_content'
        ELSE 'spam_misleading'
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.reports r
        WHERE r.target_type = 'video'
          AND r.target_id = rec.id::text
          AND r.status = 'open'
      ) THEN
        -- BEFORE INSERT trigger `reports_attach_safety_case` creates/updates safety_cases & sets case_id.
        INSERT INTO public.reports (
          public_reference,
          video_id,
          reported_user_id,
          target_type,
          target_id,
          category_code,
          source,
          reason,
          details,
          priority,
          status,
          is_anonymous
        )
        VALUES (
          'PS-AUTO-' || upper(substr(replace(rec.id::text, '-', ''), 1, 8)),
          rec.id,
          rec.uploader_id,
          'video',
          rec.id::text,
          v_category,
          'automated_triage',
          'Automated post-publish policy flag',
          'Flagged by automated post-publish triage for moderator review.',
          'P1',
          'open',
          true
        );
        v_flagged := v_flagged + 1;
      END IF;
    ELSIF rec.creator_verified THEN
      v_auto_approved := v_auto_approved + 1;
    END IF;

    UPDATE public.videos
    SET
      triaged_at = now(),
      reviewed_at = CASE
        WHEN NOT v_is_flagged AND rec.creator_verified THEN coalesce(reviewed_at, now())
        ELSE reviewed_at
      END
    WHERE id = rec.id;
  END LOOP;

  RETURN jsonb_build_object(
    'scanned', v_scanned,
    'auto_approved', v_auto_approved,
    'flagged', v_flagged
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_automated_content_triage(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_automated_content_triage(integer) TO authenticated, service_role;
