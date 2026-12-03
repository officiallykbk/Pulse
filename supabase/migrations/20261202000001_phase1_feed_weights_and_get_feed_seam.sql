/*
# Phase 1 — The Feed Seam, Versioned Weights, and Review-Gate Lockdown

## Purpose
Establishes a single server-controlled feed entry point (`public.get_feed`) and a
single-active-row tuning lever (`public.feed_weights`) BEFORE introducing Phase 3/4
scoring changes, so every future logic or weight change has an instant no-deploy
rollback path.

## What This Migration Does
1. Creates `public.feed_weights` with a partial unique index enforcing at most ONE
   `is_active = true` row at any time, and seeds `version = 1` with baseline defaults.
2. Creates `public.feed_system_warnings` so missing active weights never fail silently:
   `get_feed` falls back to built-in code defaults (`version = 0`) AND logs a warning.
3. Fixes `videos.like_count` drift by adding `INSERT`/`DELETE` triggers on `public.likes`
   and backfilling existing counts.
4. Closes the moderation review-gate bypass:
   - Backfills pre-existing live non-mock `'ready'` videos to `'published'` so the
     existing approved catalog stays online during cutover.
   - Restricts `public_select_videos` RLS, `search_public_videos`, watch-progress RPCs,
     and `get_feed` strictly to `is_active = true AND status = 'published' AND reviewed_at IS NOT NULL`.
   - Adds a `BEFORE INSERT OR UPDATE` trigger preventing non-admin clients from
     self-publishing or forging `reviewed_at` / `reviewed_by`.
5. Creates `public.get_feed(p_limit, p_session_id, ...)` (`SECURITY DEFINER`) and revokes
   `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` (callable only via `service_role`
   from the Cloudflare Pages `/api/feed` seam), while also locking down legacy
   `get_personalized_feed`.
*/

-- ============================================================================
-- 1. Versioned tuning table: public.feed_weights
--    Human operators tune the feed by inserting a new version row and flipping
--    is_active = true in a single transaction. Flipping back rolls back instantly.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feed_weights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE CHECK (version >= 1),
  is_active boolean NOT NULL DEFAULT false,
  w_complete real NOT NULL,      -- Weight on length-bucket-normalised completion rate
  w_like real NOT NULL,          -- Weight on per-impression like rate
  w_send real NOT NULL,          -- Weight on share / send rate
  w_skip_penalty real NOT NULL,  -- Subtracted weight on tag skip rate (disinterest)
  w_interest real NOT NULL,      -- Weight on 3-timescale decayed best-matching tag affinity
  w_fresh real NOT NULL,         -- Weight on EXP(-hours_since / 72) freshness decay
  w_similarity real NOT NULL,    -- Weight on followed-creator / category similarity
  w_explore real NOT NULL,       -- Weight on cold-start & top-decile hidden-audience boost
  w_local real NOT NULL,         -- Bonus for Ghana-based creators (set 0.0 for expansion)
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce that AT MOST ONE weights version can be active at any instant.
CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_weights_single_active
  ON public.feed_weights (is_active)
  WHERE is_active = true;

ALTER TABLE public.feed_weights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins_read_feed_weights" ON public.feed_weights;
CREATE POLICY "admins_read_feed_weights"
  ON public.feed_weights FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    )
  );

-- Seed baseline v1 row only if version 1 does not already exist.
INSERT INTO public.feed_weights (
  version,
  is_active,
  w_complete,
  w_like,
  w_send,
  w_skip_penalty,
  w_interest,
  w_fresh,
  w_similarity,
  w_explore,
  w_local
)
VALUES (
  1,
  NOT EXISTS (SELECT 1 FROM public.feed_weights WHERE is_active = true),
  1.0,  -- w_complete
  0.6,  -- w_like
  0.8,  -- w_send
  1.2,  -- w_skip_penalty
  0.9,  -- w_interest
  0.5,  -- w_fresh
  0.4,  -- w_similarity
  0.5,  -- w_explore
  0.2   -- w_local
)
ON CONFLICT (version) DO NOTHING;

-- ============================================================================
-- 2. Operational warning log for missing weights / runtime anomalies
--    Ensures missing active weights are never silently swallowed.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feed_system_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  message text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feed_system_warnings_created
  ON public.feed_system_warnings (created_at DESC);

ALTER TABLE public.feed_system_warnings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins_read_feed_warnings" ON public.feed_system_warnings;
CREATE POLICY "admins_read_feed_warnings"
  ON public.feed_system_warnings FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    )
  );

-- ============================================================================
-- 3. Fix denormalized videos.like_count maintenance
--    Previously likes had no counter trigger, leaving videos.like_count at 0.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.on_like_feed_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET like_count = like_count + 1
  WHERE id = NEW.video_id;

  PERFORM public.bump_user_tag_affinity(NEW.user_id, NEW.video_id, 1.0::real);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.on_like_delete_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET like_count = greatest(like_count - 1, 0)
  WHERE id = OLD.video_id;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.on_like_feed_signal() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.on_like_delete_signal() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_like_feed_signal ON public.likes;
CREATE TRIGGER trg_like_feed_signal
  AFTER INSERT ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.on_like_feed_signal();

DROP TRIGGER IF EXISTS trg_like_delete_signal ON public.likes;
CREATE TRIGGER trg_like_delete_signal
  AFTER DELETE ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.on_like_delete_signal();

-- Backfill accurate like_count from public.likes rows.
UPDATE public.videos v
SET like_count = sub.cnt
FROM (
  SELECT video_id, count(*)::integer AS cnt
  FROM public.likes
  GROUP BY video_id
) sub
WHERE v.id = sub.video_id
  AND v.like_count IS DISTINCT FROM sub.cnt;

-- ============================================================================
-- 4. Review-Gate Bypass Fix
--    Previously status IN ('published', 'ready') admitted transcoded uploads
--    before any human moderator reviewed them.
-- ============================================================================

-- 4a. Preserve existing non-mock live catalog created prior to strict review cutover.
UPDATE public.videos
SET
  status = 'published',
  reviewed_at = COALESCE(reviewed_at, created_at)
WHERE is_active = true
  AND status = 'ready'
  AND title NOT LIKE '[MOCK]%';

-- Also ensure any already-published row missing a timestamp has reviewed_at populated.
UPDATE public.videos
SET reviewed_at = COALESCE(reviewed_at, created_at)
WHERE status = 'published'
  AND reviewed_at IS NULL;

-- 4b. Prevent non-admin clients from self-publishing or forging review metadata
--     on INSERT or UPDATE.
CREATE OR REPLACE FUNCTION public.enforce_video_upload_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_moderator boolean := false;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('admin', 'moderator')
    ) INTO v_is_moderator;

    IF NOT v_is_moderator THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status NOT IN ('uploaded', 'uploading', 'pending_review') THEN
          NEW.status := 'uploaded';
        END IF;
        NEW.is_active := false;
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        -- Creators may edit title, description, tags, or toggle private/public
        -- visibility on already-published videos, but cannot self-approve.
        NEW.reviewed_by := OLD.reviewed_by;
        NEW.reviewed_at := OLD.reviewed_at;
        IF NEW.status IS DISTINCT FROM OLD.status THEN
          NEW.status := OLD.status;
        END IF;
        IF OLD.status <> 'published' OR OLD.reviewed_at IS NULL THEN
          NEW.is_active := false;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_video_upload_defaults() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_video_upload_defaults ON public.videos;
CREATE TRIGGER trg_enforce_video_upload_defaults
  BEFORE INSERT OR UPDATE ON public.videos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_video_upload_defaults();

-- 4c. Tighten public_select_videos RLS so unreviewed ('ready' / 'pending_review')
--     videos are NEVER visible to the public feed or direct table reads.
DROP POLICY IF EXISTS "public_select_videos" ON public.videos;
CREATE POLICY "public_select_videos"
ON public.videos FOR SELECT
TO anon, authenticated
USING (
  (
    is_active = true
    AND status = 'published'
    AND reviewed_at IS NOT NULL
    AND visibility IN ('public', 'age_restricted')
  )
  OR (auth.uid() IS NOT NULL AND uploader_id = auth.uid())
  OR (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
        AND profiles.role IN ('admin', 'moderator')
    )
  )
);

-- 4d. Align search_public_videos and watch/insight RPCs with the strict review gate
--     AND allow age_restricted visibility on progress/insight checkpoints.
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
    AND v.status = 'published'
    AND v.reviewed_at IS NOT NULL
    AND v.visibility IN ('public', 'age_restricted')
  ORDER BY relevance DESC, v.created_at DESC
  LIMIT least(greatest(coalesce(result_limit, 30), 1), 50);
$function$;

CREATE OR REPLACE FUNCTION public.save_video_watch_progress(
  target_video_id uuid,
  position_seconds integer,
  did_complete boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  viewer uuid := auth.uid();
  video_duration integer;
  safe_position integer;
BEGIN
  IF viewer IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT duration_seconds INTO video_duration
  FROM public.videos
  WHERE id = target_video_id
    AND is_active = true
    AND status = 'published'
    AND reviewed_at IS NOT NULL
    AND visibility IN ('public', 'age_restricted');

  IF video_duration IS NULL THEN
    RAISE EXCEPTION 'Video is unavailable';
  END IF;

  safe_position := least(greatest(coalesce(position_seconds, 0), 0), greatest(video_duration, 0));

  INSERT INTO public.video_watch_progress (user_id, video_id, last_position_seconds, completed, updated_at)
  VALUES (viewer, target_video_id, safe_position, coalesce(did_complete, false), now())
  ON CONFLICT (user_id, video_id) DO UPDATE SET
    last_position_seconds = EXCLUDED.last_position_seconds,
    completed = public.video_watch_progress.completed OR EXCLUDED.completed,
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_video_watch_progress(uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_video_watch_progress(uuid, integer, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_video_viewing_insight(
  target_video_id uuid,
  session_watched_seconds integer,
  did_complete boolean DEFAULT false,
  did_skip boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  viewer uuid := auth.uid();
  insights_allowed boolean := false;
  video_is_available boolean := false;
BEGIN
  IF viewer IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF session_watched_seconds IS NULL OR session_watched_seconds < 1 OR session_watched_seconds > 600 THEN
    RAISE EXCEPTION 'Invalid viewing summary';
  END IF;

  SELECT viewing_insights INTO insights_allowed FROM public.profiles WHERE id = viewer;
  IF NOT coalesce(insights_allowed, false) THEN RETURN; END IF;

  DELETE FROM public.video_viewing_insights
    WHERE updated_at < now() - interval '90 days';

  SELECT EXISTS (
    SELECT 1 FROM public.videos
    WHERE id = target_video_id
      AND is_active = true
      AND status = 'published'
      AND reviewed_at IS NOT NULL
      AND visibility IN ('public', 'age_restricted')
  ) INTO video_is_available;

  IF NOT video_is_available THEN RAISE EXCEPTION 'Video is unavailable'; END IF;

  INSERT INTO public.video_viewing_insights (user_id, video_id, watched_seconds, completed, skipped, updated_at)
    VALUES (viewer, target_video_id, session_watched_seconds,
      coalesce(did_complete, false), coalesce(did_skip, false), now())
  ON CONFLICT (user_id, video_id) DO UPDATE SET
    watched_seconds = public.video_viewing_insights.watched_seconds + EXCLUDED.watched_seconds,
    completed = public.video_viewing_insights.completed OR EXCLUDED.completed,
    skipped = public.video_viewing_insights.skipped OR EXCLUDED.skipped,
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.record_video_viewing_insight(uuid, integer, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_video_viewing_insight(uuid, integer, boolean, boolean) TO authenticated;

-- Update partial indexes to match the reviewed-only admission predicate.
DROP INDEX IF EXISTS public.idx_videos_public_feed;
CREATE INDEX idx_videos_public_feed
  ON public.videos (created_at DESC)
  WHERE is_active = true
    AND status = 'published'
    AND reviewed_at IS NOT NULL
    AND visibility IN ('public', 'age_restricted');

DROP INDEX IF EXISTS public.idx_videos_feed_ranking;
CREATE INDEX idx_videos_feed_ranking
  ON public.videos (trending_score DESC, quality_score DESC, created_at DESC)
  WHERE is_active = true
    AND status = 'published'
    AND reviewed_at IS NOT NULL
    AND visibility IN ('public', 'age_restricted');

-- ============================================================================
-- 5. Single Server-Side Feed Entry Point: public.get_feed
--    - Callable with 2 arguments: get_feed(limit, session_id), or with optional
--      server-verified p_user_id / p_allow_personalise / p_exclude_video_ids from
--      the Cloudflare Pages /api/feed seam.
--    - Loads active feed_weights ONCE per call; logs & falls back to v0 defaults
--      if no active row exists.
--    - Never admits unreviewed video.
--    - Joins uploader profile fields so one request serves the entire card.
--    - Revoked from anon & authenticated so browsers cannot pass weights or spoof
--      another user's ID.
-- ============================================================================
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
  weights_version integer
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
  -- Anonymous users NEVER receive personalised ranking before clearing the age gate.
  v_can_personalise boolean := (v_viewer IS NOT NULL) OR coalesce(p_allow_personalise, false);
  v_session text := CASE
    WHEN v_can_personalise THEN coalesce(nullif(trim(p_session_id), ''), 'pulse-cold-session')
    ELSE 'pulse-unverified-cold'
  END;
  v_excluded uuid[] := coalesce(p_exclude_video_ids, '{}'::uuid[]);

  -- Single weights record loaded ONCE per request (Phase 1 seam).
  v_weights public.feed_weights%ROWTYPE;
  v_weights_found boolean := false;
  v_db_tags text[] := '{}'::text[];
BEGIN
  -- 1. Load active weights row once per request.
  SELECT fw.*
  INTO v_weights
  FROM public.feed_weights fw
  WHERE fw.is_active = true
  LIMIT 1;

  v_weights_found := FOUND;

  IF NOT v_weights_found THEN
    -- Code default fallback (version = 0) + explicit warning log (never silent).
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

  -- 3. Phase 1 seam query (full length-bucket completion, disinterest, 3-window
  --    interest, and hard diversity re-ranking replace this body in Phases 3 & 4).
  RETURN QUERY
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
  scored AS (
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
      (
        v.id = ANY(v_excluded)
        OR EXISTS (SELECT 1 FROM viewer_seen vs WHERE vs.video_id = v.id)
      ) AS is_seen,
      CASE
        WHEN v_can_personalise AND (
          EXISTS (SELECT 1 FROM viewer_follows vf WHERE vf.following_id = v.uploader_id)
          OR (cardinality(v_db_tags) > 0 AND v.tags && v_db_tags)
        ) THEN 'affinity'
        WHEN v.impression_count < 50 AND v.created_at > now() - interval '48 hours' THEN 'cold_start'
        ELSE 'ranked'
      END AS feed_bucket,
      (
        -- Baseline seam score driven by active feed_weights row (replaced in Phase 3)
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
      )::real AS seam_score
    FROM candidate_pool cp
    JOIN public.videos v ON v.id = cp.id
    LEFT JOIN public.profiles p ON p.id = v.uploader_id
  )
  SELECT
    s.id,
    s.title,
    s.description,
    s.video_url,
    s.thumbnail_url,
    s.duration_seconds,
    s.uploader_id,
    s.uploader_display_name,
    s.uploader_avatar_url,
    s.is_active,
    s.status,
    s.visibility,
    s.hls_master_url,
    s.category,
    s.tags,
    s.view_count,
    s.like_count,
    s.comment_count,
    s.share_count,
    s.created_at,
    s.quality_score,
    s.trending_score,
    CASE WHEN s.is_seen THEN 'recycled' ELSE s.feed_bucket END AS feed_bucket,
    v_weights.version AS weights_version
  FROM scored s
  ORDER BY
    s.is_seen ASC,
    s.seam_score DESC,
    s.created_at DESC,
    s.id ASC
  LIMIT v_limit;
END;
$$;

-- Lock down execution: browsers (anon / authenticated) cannot call get_feed directly
-- or pass arbitrary personalisation flags; only the server-side /api/feed seam (service_role) may execute it.
REVOKE ALL ON FUNCTION public.get_feed(integer, text, uuid, boolean, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_feed(integer, text, uuid, boolean, uuid[]) TO service_role;

-- Also lock down legacy get_personalized_feed so clients cannot pass arbitrary p_affinity_tags to bypass get_feed.
REVOKE ALL ON FUNCTION public.get_personalized_feed(text, integer, uuid[], text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_personalized_feed(text, integer, uuid[], text[], text[]) TO service_role;
