/*
# Open-Season Auto-Publishing, Background HLS Upgrade, and Security Gates

## Purpose
1. **Immediate Creator Publishing ("Open Season"):**
   - Creators no longer wait for manual admin approval before their videos go live.
   - Public and 18+ uploads publish immediately (`status = 'published'`, `is_active = true`,
     `reviewed_at = NULL`), while `private` uploads stay hidden (`is_active = false`).
   - `reviewed_at IS NULL` remains intact (and unforgeable by non-admins) as the post-publish
     audit queue for human moderators or future automated verification agents.
   - Rejected videos (`status = 'rejected'`) remain locked so creators cannot self-override
     a moderator takedown.
2. **Zero-Downtime Background HLS Transcoding (`claim_video_job`):**
   - Claims both queued `'uploaded'` jobs AND live `'published'` raw uploads (`hls_master_url IS NULL`)
     while keeping live `'published'` videos active during transcoding.
3. **Feed, Search, RLS & Progress Unblocking:**
   - Removes `AND reviewed_at IS NOT NULL` from `public_select_videos`, `search_public_videos`,
     `save_video_watch_progress`, `record_video_viewing_insight`, `get_feed`, `feed_diagnostics`,
     and supporting partial indexes.
4. **Security & Format Fixes:**
   - Prevents `profiles.role` self-promotion and `is_banned` self-unban via a `BEFORE INSERT OR UPDATE`
     trigger (`public.enforce_profile_privileged_fields`).
   - Adds `.mov` (`video/quicktime`) and HLS MIME types to the `videos` storage bucket.
   - Revokes `anon` write/update/delete policies on `storage.objects` (`videos` bucket) and blocks
     unauthenticated listing/reading of `restricted/%` paths via PostgREST storage policies.
*/

-- ============================================================================
-- 1. Backfill any stuck pre-moderation uploads to live (unless private/rejected/failed)
-- ============================================================================
UPDATE public.videos
SET
  status = 'published',
  is_active = (visibility <> 'private')
WHERE status IN ('pending_review', 'ready', 'uploaded')
  AND rejection_reason IS NULL;

-- ============================================================================
-- 2. Protect profiles.role and ban fields from client self-escalation
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_profile_privileged_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = 'admin'
    ) INTO v_is_admin;

    IF NOT v_is_admin THEN
      IF TG_OP = 'INSERT' THEN
        NEW.role := 'user';
        NEW.is_banned := false;
        NEW.banned_at := NULL;
        NEW.ban_reason := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.role := OLD.role;
        NEW.is_banned := OLD.is_banned;
        NEW.banned_at := OLD.banned_at;
        NEW.ban_reason := OLD.ban_reason;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_profile_privileged_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_profile_privileged_fields ON public.profiles;
CREATE TRIGGER trg_enforce_profile_privileged_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_profile_privileged_fields();

-- ============================================================================
-- 3. Allow immediate creator publishing while protecting review/takedown fields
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
        -- Preserve moderator audit metadata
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

DROP TRIGGER IF EXISTS trg_enforce_video_upload_defaults ON public.videos;
CREATE TRIGGER trg_enforce_video_upload_defaults
  BEFORE INSERT OR UPDATE ON public.videos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_video_upload_defaults();

-- ============================================================================
-- 4. Zero-downtime worker job claiming & heartbeats
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_video_job(p_worker_id text)
RETURNS SETOF public.videos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_video_id uuid;
BEGIN
  SELECT id INTO v_video_id
  FROM public.videos
  WHERE (
    status = 'uploaded'
    OR (
      status = 'published'
      AND hls_master_url IS NULL
      AND raw_video_url IS NOT NULL
      AND (raw_video_url LIKE 'raw/%' OR raw_video_url LIKE '%/videos/raw/%')
      AND (locked_by IS NULL OR COALESCE(heartbeat_at, locked_at) < (NOW() - INTERVAL '15 minutes'))
    )
    OR (
      status = 'processing'
      AND COALESCE(heartbeat_at, locked_at) < (NOW() - INTERVAL '15 minutes')
    )
  )
  AND attempt_count < 3
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_video_id IS NOT NULL THEN
    RETURN QUERY
    UPDATE public.videos
    SET status = CASE WHEN status = 'published' THEN 'published' ELSE 'processing' END,
        locked_by = p_worker_id,
        locked_at = NOW(),
        heartbeat_at = NOW(),
        attempt_count = attempt_count + 1,
        error_message = NULL
    WHERE id = v_video_id
    RETURNING *;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.heartbeat_video_job(p_video_id uuid, p_worker_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated boolean := false;
BEGIN
  UPDATE public.videos
  SET heartbeat_at = NOW()
  WHERE id = p_video_id
    AND locked_by = p_worker_id
    AND status IN ('processing', 'published');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- ============================================================================
-- 5. Storage bucket MIME types (.mov + HLS) & storage.objects RLS lockdown
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'videos',
  'videos',
  true,
  104857600,
  ARRAY[
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/vnd.apple.mpegurl',
    'application/x-mpegurl',
    'video/mp2t',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 104857600,
  allowed_mime_types = ARRAY[
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/vnd.apple.mpegurl',
    'application/x-mpegurl',
    'video/mp2t',
    'image/jpeg',
    'image/png',
    'image/webp'
  ];

DROP POLICY IF EXISTS "public_read_videos" ON storage.objects;
CREATE POLICY "public_read_videos" ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (
    bucket_id = 'videos'
    AND name NOT LIKE 'restricted/%'
  );

DROP POLICY IF EXISTS "allow_upload_videos" ON storage.objects;
DROP POLICY IF EXISTS "authenticated_upload_videos" ON storage.objects;
CREATE POLICY "authenticated_upload_videos" ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'videos'
    AND (name LIKE 'raw/%' OR name LIKE 'posters/%')
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_banned = true
    )
  );

DROP POLICY IF EXISTS "allow_update_videos" ON storage.objects;
DROP POLICY IF EXISTS "allow_delete_videos" ON storage.objects;
DROP POLICY IF EXISTS "owner_or_admin_delete_videos" ON storage.objects;
CREATE POLICY "owner_or_admin_delete_videos" ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'videos'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'moderator')
      )
    )
  );

-- ============================================================================
-- 6. Remove pre-publish reviewed_at gate from RLS, Search, Progress & Indexes
-- ============================================================================
DROP POLICY IF EXISTS "public_select_videos" ON public.videos;
CREATE POLICY "public_select_videos"
ON public.videos FOR SELECT
TO anon, authenticated
USING (
  (
    is_active = true
    AND status IN ('published', 'ready')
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
    AND status IN ('published', 'ready')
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
      AND status IN ('published', 'ready')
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

DROP INDEX IF EXISTS public.idx_videos_public_feed;
CREATE INDEX idx_videos_public_feed
  ON public.videos (created_at DESC)
  WHERE is_active = true
    AND status IN ('published', 'ready')
    AND visibility IN ('public', 'age_restricted');

DROP INDEX IF EXISTS public.idx_videos_feed_ranking;
CREATE INDEX idx_videos_feed_ranking
  ON public.videos (trending_score DESC, quality_score DESC, created_at DESC)
  WHERE is_active = true
    AND status IN ('published', 'ready')
    AND visibility IN ('public', 'age_restricted');

DROP INDEX IF EXISTS public.idx_videos_uploader_published;
CREATE INDEX idx_videos_uploader_published
  ON public.videos (uploader_id, created_at DESC)
  INCLUDE (view_count)
  WHERE is_active = true
    AND status IN ('published', 'ready')
    AND visibility IN ('public', 'age_restricted');

-- Index for asynchronous post-publish review / future verification agent queue
CREATE INDEX IF NOT EXISTS idx_videos_unreviewed_live
  ON public.videos (created_at DESC)
  WHERE status = 'published' AND reviewed_at IS NULL;

-- ============================================================================
-- 7. Update public.get_feed to admit published videos without waiting for reviewed_at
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

-- ============================================================================
-- 8. Align feed_diagnostics candidate pool with auto-published catalog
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

  WITH creator_totals AS MATERIALIZED (
    SELECT
      v.uploader_id,
      coalesce(sum(v.view_count), 0)::bigint AS creator_total_views
    FROM public.videos v
    WHERE v.uploader_id IS NOT NULL
      AND v.is_active = true
      AND v.status IN ('published', 'ready')
    GROUP BY v.uploader_id
  ),
  candidate_pool AS MATERIALIZED (
    SELECT v.id
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status IN ('published', 'ready')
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
