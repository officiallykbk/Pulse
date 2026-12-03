/*
# Phase 2 — Feed Signals, Randomised Position Logging, and Aggregate Views

## Purpose
Captures unbiased per-impression telemetry required by Phases 3, 4, and 5:
1. `public.feed_outcome` enum: `none | skip | complete | like | save | send`.
2. `public.feed_served` event log recording `session_id`, `video_id`, nullable
   `user_id`, true score rank (`position`), actual served slot (`position_randomised`),
   `served_at`, `outcome`, `first_frame_ms` (to separate 3G stalls from boring content),
   `watched_ms`, and per-action boolean flags so liking/sharing a finished clip never
   hides its completion signal.
3. Randomised position inside `public.get_feed`: ~10% of served items receive a random
   slot swap within the batch so downstream tuning can separate top-of-feed position
   bias from true video quality.
4. `public.record_feed_outcome` (`SECURITY DEFINER`) for atomic swipe-leave outcome
   write-back.
5. `public.video_stats` and `public.tag_stats` views for candidate scoring and
   tag-level disinterest.
*/

-- ============================================================================
-- 1. Outcome enum for served feed impressions
-- ============================================================================
DO $$
BEGIN
  CREATE TYPE public.feed_outcome AS ENUM (
    'none',
    'skip',
    'complete',
    'like',
    'save',
    'send'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- 2. Event log: public.feed_served
--    One row per video served in a feed batch; updated once when the viewer
--    swipes away from the card.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feed_served (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id text NOT NULL,
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  position integer NOT NULL CHECK (position >= 1),
  position_randomised integer NOT NULL CHECK (position_randomised >= 1),
  was_randomised boolean NOT NULL DEFAULT false,
  served_at timestamptz NOT NULL DEFAULT now(),
  outcome public.feed_outcome NOT NULL DEFAULT 'none',
  first_frame_ms integer CHECK (first_frame_ms IS NULL OR first_frame_ms >= 0),
  watched_ms integer CHECK (watched_ms IS NULL OR watched_ms >= 0),
  did_complete boolean NOT NULL DEFAULT false,
  did_skip boolean NOT NULL DEFAULT false,
  did_like boolean NOT NULL DEFAULT false,
  did_save boolean NOT NULL DEFAULT false,
  did_send boolean NOT NULL DEFAULT false,
  weights_version integer NOT NULL DEFAULT 1,
  outcome_at timestamptz
);

-- Fast lookups for session history (last-5 diversity & 3-window decayed counters)
CREATE INDEX IF NOT EXISTS idx_feed_served_session_recent
  ON public.feed_served (session_id, served_at DESC);

CREATE INDEX IF NOT EXISTS idx_feed_served_user_recent
  ON public.feed_served (user_id, served_at DESC)
  WHERE user_id IS NOT NULL;

-- Fast per-video and per-tag outcome aggregation
CREATE INDEX IF NOT EXISTS idx_feed_served_video_outcome
  ON public.feed_served (video_id, outcome);

-- Fast position-bias evaluation on the ~10% randomised slice
CREATE INDEX IF NOT EXISTS idx_feed_served_randomised
  ON public.feed_served (position_randomised, outcome)
  WHERE was_randomised = true;

ALTER TABLE public.feed_served ENABLE ROW LEVEL SECURITY;

-- Locked against direct browser writes; readable by admins/moderators for diagnostics.
DROP POLICY IF EXISTS "admins_read_feed_served" ON public.feed_served;
CREATE POLICY "admins_read_feed_served"
  ON public.feed_served FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    )
  );

-- ============================================================================
-- 3. Per-video and per-tag signal views: video_stats & tag_stats
--    Combines feed_served event outcomes with durable table counts so cold-start
--    likes/saves/shares recorded prior to Phase 2 are preserved.
-- ============================================================================
CREATE OR REPLACE VIEW public.video_stats AS
WITH served_agg AS (
  SELECT
    fs.video_id,
    count(*)::bigint AS served_impressions,
    count(*) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS served_completes,
    count(*) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip)::bigint AS served_skips,
    count(*) FILTER (WHERE fs.outcome = 'like' OR fs.did_like)::bigint AS served_likes,
    count(*) FILTER (WHERE fs.outcome = 'save' OR fs.did_save)::bigint AS served_saves,
    count(*) FILTER (WHERE fs.outcome = 'send' OR fs.did_send)::bigint AS served_sends,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY fs.first_frame_ms)
      FILTER (WHERE fs.first_frame_ms IS NOT NULL)::real AS median_first_frame_ms
  FROM public.feed_served fs
  GROUP BY fs.video_id
)
SELECT
  v.id AS video_id,
  greatest(coalesce(sa.served_impressions, 0), v.impression_count::bigint, v.view_count::bigint) AS impressions,
  greatest(coalesce(sa.served_completes, 0), v.completion_count::bigint) AS completes,
  greatest(coalesce(sa.served_skips, 0), v.skip_count::bigint) AS skips,
  greatest(coalesce(sa.served_likes, 0), v.like_count::bigint) AS likes,
  greatest(coalesce(sa.served_saves, 0), v.save_count::bigint) AS saves,
  greatest(coalesce(sa.served_sends, 0), v.share_count::bigint) AS sends,
  sa.median_first_frame_ms
FROM public.videos v
LEFT JOIN served_agg sa ON sa.video_id = v.id;

CREATE OR REPLACE VIEW public.tag_stats AS
SELECT
  lower(trim(tag_elem)) AS tag,
  count(fs.id)::bigint AS exposures,
  count(fs.id) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip)::bigint AS skips,
  count(fs.id) FILTER (WHERE fs.outcome = 'complete' OR fs.did_complete)::bigint AS completes,
  CASE
    WHEN count(fs.id) > 0
    THEN (count(fs.id) FILTER (WHERE fs.outcome = 'skip' OR fs.did_skip))::real / count(fs.id)::real
    ELSE 0.0::real
  END AS skip_rate
FROM public.feed_served fs
JOIN public.videos v ON v.id = fs.video_id
CROSS JOIN LATERAL unnest(v.tags) AS tag_elem
WHERE trim(tag_elem) <> ''
GROUP BY lower(trim(tag_elem));

-- ============================================================================
-- 4. Outcome write-back RPC: public.record_feed_outcome
--    Called when the swiper leaves a video card. Enforces monotonic outcome
--    precedence (send > save > like > complete > skip > none) so a late beacon
--    never downgrades an explicit engagement action.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.feed_outcome_rank(p_out public.feed_outcome)
RETURNS integer
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE p_out
    WHEN 'send' THEN 5
    WHEN 'save' THEN 4
    WHEN 'like' THEN 3
    WHEN 'complete' THEN 2
    WHEN 'skip' THEN 1
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.record_feed_outcome(
  p_served_id uuid,
  p_session_id text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_outcome public.feed_outcome DEFAULT 'none',
  p_first_frame_ms integer DEFAULT NULL,
  p_watched_ms integer DEFAULT NULL,
  p_did_complete boolean DEFAULT false,
  p_did_skip boolean DEFAULT false,
  p_did_like boolean DEFAULT false,
  p_did_save boolean DEFAULT false,
  p_did_send boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.feed_served%ROWTYPE;
  v_clean_session text := coalesce(nullif(trim(p_session_id), ''), 'pulse-unverified-cold');
  v_next_outcome public.feed_outcome;
  v_new_complete boolean;
  v_new_skip boolean;
BEGIN
  IF p_served_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT *
  INTO v_existing
  FROM public.feed_served
  WHERE id = p_served_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Verify caller matches either the session_id or authenticated user_id that received the impression
  IF v_existing.session_id <> 'pulse-unverified-cold'
     AND v_existing.session_id <> v_clean_session
     AND (p_user_id IS NULL OR v_existing.user_id IS DISTINCT FROM p_user_id) THEN
    RETURN false;
  END IF;

  -- Pick higher-intent outcome so positive actions are never overwritten by 'none' or 'skip'
  IF public.feed_outcome_rank(coalesce(p_outcome, 'none')) >= public.feed_outcome_rank(v_existing.outcome) THEN
    v_next_outcome := coalesce(p_outcome, 'none');
  ELSE
    v_next_outcome := v_existing.outcome;
  END IF;

  v_new_complete := v_existing.did_complete OR coalesce(p_did_complete, false) OR (v_next_outcome = 'complete');
  -- A video that was completed is never simultaneously counted as skipped
  v_new_skip := (NOT v_new_complete) AND (v_existing.did_skip OR coalesce(p_did_skip, false) OR (v_next_outcome = 'skip'));
  IF v_new_complete AND v_next_outcome = 'skip' THEN
    v_next_outcome := 'complete';
  END IF;

  UPDATE public.feed_served
  SET
    user_id = coalesce(v_existing.user_id, p_user_id),
    outcome = v_next_outcome,
    first_frame_ms = coalesce(p_first_frame_ms, v_existing.first_frame_ms),
    watched_ms = greatest(coalesce(p_watched_ms, 0), coalesce(v_existing.watched_ms, 0)),
    did_complete = v_new_complete,
    did_skip = v_new_skip,
    did_like = v_existing.did_like OR coalesce(p_did_like, false) OR (v_next_outcome = 'like'),
    did_save = v_existing.did_save OR coalesce(p_did_save, false) OR (v_next_outcome = 'save'),
    did_send = v_existing.did_send OR coalesce(p_did_send, false) OR (v_next_outcome = 'send'),
    outcome_at = now()
  WHERE id = p_served_id;

  -- Keep denormalised videos counters synchronised on first transition
  IF (NOT v_existing.did_complete) AND v_new_complete THEN
    UPDATE public.videos
    SET completion_count = completion_count + 1
    WHERE id = v_existing.video_id;
  ELSIF (NOT v_existing.did_skip) AND v_new_skip THEN
    UPDATE public.videos
    SET skip_count = skip_count + 1
    WHERE id = v_existing.video_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_feed_outcome(
  uuid, text, uuid, public.feed_outcome, integer, integer, boolean, boolean, boolean, boolean, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_feed_outcome(
  uuid, text, uuid, public.feed_outcome, integer, integer, boolean, boolean, boolean, boolean, boolean
) TO service_role;

-- ============================================================================
-- 5. Update public.get_feed to assign ~10% randomised positions and log every
--    served row into public.feed_served
-- ============================================================================
DROP FUNCTION IF EXISTS public.get_feed(integer, text, uuid, boolean, uuid[]);

CREATE FUNCTION public.get_feed(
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
  v_can_personalise boolean := (v_viewer IS NOT NULL) OR coalesce(p_allow_personalise, false);
  v_session text := CASE
    WHEN v_can_personalise THEN coalesce(nullif(trim(p_session_id), ''), 'pulse-cold-session')
    ELSE 'pulse-unverified-cold'
  END;
  v_excluded uuid[] := coalesce(p_exclude_video_ids, '{}'::uuid[]);

  v_weights public.feed_weights%ROWTYPE;
  v_weights_found boolean := false;
  v_db_tags text[] := '{}'::text[];

  -- Arrays for O(limit) in-memory ~10% position randomisation before logging
  v_ids uuid[];
  v_pos_rand integer[];
  v_was_rand boolean[];
  v_batch_len integer;
  v_idx integer;
  v_swap_idx integer;
  v_tmp_pos integer;
BEGIN
  -- 1. Load active weights row ONCE per request.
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

  -- 2. Load signed-in viewer's durable tag affinities when personalisation is permitted.
  IF v_can_personalise AND v_viewer IS NOT NULL THEN
    SELECT coalesce(array_agg(uta.tag ORDER BY uta.affinity_score DESC), '{}'::text[])
    INTO v_db_tags
    FROM (
      SELECT tag, affinity_score
      FROM public.user_tag_affinities
      WHERE user_id = v_viewer
      ORDER BY affinity_score DESC
      LIMIT 10
    ) uta;
  END IF;

  -- 3. Materialise ranked batch into a temporary array of candidate video IDs
  --    (Phase 3 & 4 upgrade the scoring and diversity re-ranking inside this step).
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
  candidate_pool AS (
    SELECT v.id
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status = 'published'
      AND v.reviewed_at IS NOT NULL
      AND v.visibility IN ('public', 'age_restricted')
    ORDER BY v.trending_score DESC, v.quality_score DESC, v.created_at DESC
    LIMIT 200
  ),
  ranked AS (
    SELECT
      v.id,
      (
        v.id = ANY(v_excluded)
        OR EXISTS (SELECT 1 FROM viewer_seen vs WHERE vs.video_id = v.id)
      ) AS is_seen,
      (
        (v_weights.w_fresh * exp(-greatest(extract(epoch FROM (now() - v.created_at)) / 3600.0, 0.0) / 72.0))
        + (v_weights.w_complete * coalesce(v.quality_score, 0.5))
        + CASE
            WHEN v_can_personalise AND EXISTS (SELECT 1 FROM viewer_follows vf WHERE vf.following_id = v.uploader_id)
            THEN v_weights.w_similarity
            ELSE 0.0
          END
        + CASE
            WHEN v_can_personalise AND cardinality(v_db_tags) > 0 AND v.tags && v_db_tags
            THEN v_weights.w_interest
            ELSE 0.0
          END
        + CASE
            WHEN v.impression_count < 50 AND v.created_at > now() - interval '48 hours'
            THEN v_weights.w_explore * (1.0 - (v.impression_count::real / 50.0))
            ELSE 0.0
          END
        + CASE
            WHEN v_can_personalise
            THEN (((hashtext(v_session || ':' || v.id::text) & 2147483647)::real / 2147483647.0) - 0.5) * 0.15
            ELSE 0.0
          END
      )::real AS seam_score,
      v.created_at
    FROM candidate_pool cp
    JOIN public.videos v ON v.id = cp.id
    ORDER BY
      is_seen ASC,
      seam_score DESC,
      v.created_at DESC,
      v.id ASC
    LIMIT v_limit
  )
  SELECT coalesce(array_agg(r.id), '{}'::uuid[])
  INTO v_ids
  FROM ranked r;

  v_batch_len := coalesce(cardinality(v_ids), 0);
  IF v_batch_len = 0 THEN
    RETURN;
  END IF;

  -- 4. RANDOMISED POSITION (~10% of served items):
  --    Initialise served slots 1..N equal to true rank 1..N, then for ~10% of
  --    positions swap with a random distinct slot in the batch so downstream
  --    evaluation can separate position bias ("top of feed") from taste.
  v_pos_rand := ARRAY(SELECT g FROM generate_series(1, v_batch_len) AS g);
  v_was_rand := ARRAY(SELECT false FROM generate_series(1, v_batch_len));

  IF v_batch_len >= 2 THEN
    FOR v_idx IN 1..v_batch_len LOOP
      IF random() < 0.10 THEN
        -- Pick a distinct slot in 1..v_batch_len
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

  -- 5. Log served impressions into public.feed_served and bump impression_count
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
    CASE
      WHEN v.id = ANY(v_excluded) THEN 'recycled'
      WHEN v.impression_count < 50 AND v.created_at > now() - interval '48 hours' THEN 'cold_start'
      ELSE 'ranked'
    END AS feed_bucket,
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
