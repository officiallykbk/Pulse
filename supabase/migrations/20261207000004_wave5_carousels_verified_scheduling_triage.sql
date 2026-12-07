/*
# Wave 5: Photo Carousels, Verified Creator Badge, Post-Publish Triage & Scheduled Publishing

## Summary
1. `public.profiles.is_verified` locked inside `enforce_profile_privileged_fields()` so only
   `admin` / `moderator` roles can grant or revoke verification badges.
2. `public.videos` additive columns:
   - `media_type text NOT NULL DEFAULT 'video' CHECK (media_type IN ('video', 'carousel'))`
   - `carousel_images jsonb` (validated array of 1..10 image objects when `media_type = 'carousel'`)
   - `publish_at timestamptz` (optional future scheduled publish timestamp)
3. Dependent Trigger & RLS Updates:
   - `enforce_video_upload_defaults()`: keeps `is_active = false` while `publish_at > now()`,
     so `get_feed`, `search_public_videos`, and public grids never surface scheduled posts early.
   - `"public_select_videos"` RLS: requires `(publish_at IS NULL OR publish_at <= now())` for
     public readers while allowing creators (`uploader_id = auth.uid()`) to view their own scheduled posts.
   - `claim_video_job(p_worker_id)`: excludes `media_type = 'carousel'` and future-scheduled raw jobs
     only where appropriate (`coalesce(media_type, 'video') = 'video'`) so FFmpeg never claims image carousels.
4. Dependent RPC Updates:
   - `get_following_feed` & `search_public_creators`: expose `is_verified`, `media_type`, `carousel_images`,
     `share_mp4_url`, `captions_url`, and enforce `(v.publish_at IS NULL OR v.publish_at <= now())`.
5. Background Maintenance RPCs (called by worker & admin):
   - `publish_due_scheduled_videos()`: flips due scheduled posts (`publish_at <= now()`) to `is_active = true`.
   - `run_automated_content_triage(p_limit)`: post-publish review agent scanning `reviewed_at IS NULL`,
     auto-clearing clean uploads from verified/established creators and filing P1 moderation reports
     for suspicious spam/scam text patterns.
6. Storage Bucket MIME Types:
   - Ensures `text/vtt` (WebVTT captions) and `image/webp` are permitted on the `videos` storage bucket.
*/

-- ============================================================================
-- 1. Verified Creator Badge & Privilege Lock on public.profiles
-- ============================================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.enforce_profile_privileged_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
  v_is_moderator boolean := false;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    SELECT
      coalesce(bool_or(p.role = 'admin'), false),
      coalesce(bool_or(p.role IN ('admin', 'moderator')), false)
    INTO v_is_admin, v_is_moderator
    FROM public.profiles p
    WHERE p.id = auth.uid();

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

REVOKE ALL ON FUNCTION public.enforce_profile_privileged_fields() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Photo Carousels & Scheduled Publishing Columns on public.videos
-- ============================================================================
ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS media_type text NOT NULL DEFAULT 'video',
  ADD COLUMN IF NOT EXISTS carousel_images jsonb,
  ADD COLUMN IF NOT EXISTS publish_at timestamptz;

ALTER TABLE public.videos
  DROP CONSTRAINT IF EXISTS videos_media_type_chk;

ALTER TABLE public.videos
  ADD CONSTRAINT videos_media_type_chk
  CHECK (media_type IN ('video', 'carousel'));

ALTER TABLE public.videos
  DROP CONSTRAINT IF EXISTS videos_carousel_images_chk;

ALTER TABLE public.videos
  ADD CONSTRAINT videos_carousel_images_chk
  CHECK (
    (media_type = 'video' AND (carousel_images IS NULL OR jsonb_typeof(carousel_images) = 'array'))
    OR (
      media_type = 'carousel'
      AND carousel_images IS NOT NULL
      AND jsonb_typeof(carousel_images) = 'array'
      AND jsonb_array_length(carousel_images) BETWEEN 1 AND 10
    )
  );

CREATE INDEX IF NOT EXISTS idx_videos_scheduled_due
  ON public.videos (publish_at ASC)
  WHERE publish_at IS NOT NULL
    AND is_active = false
    AND visibility <> 'private'
    AND status IN ('published', 'ready');

-- ============================================================================
-- 3. Update enforce_video_upload_defaults & public_select_videos for Scheduling
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_video_upload_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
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
        NEW.is_active := (NEW.visibility <> 'private' AND NEW.status = 'published' AND v_is_due);
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
        NEW.rejection_reason := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.uploader_id := OLD.uploader_id;
        NEW.media_type := OLD.media_type;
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

        IF OLD.status IN ('rejected', 'failed') THEN
          NEW.status := OLD.status;
          NEW.is_active := false;
        ELSE
          IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('published', 'uploaded') THEN
            NEW.status := OLD.status;
          END IF;
          NEW.is_active := (NEW.visibility <> 'private' AND NEW.status IN ('published', 'ready') AND v_is_due);
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_video_upload_defaults() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "public_select_videos" ON public.videos;
CREATE POLICY "public_select_videos"
ON public.videos FOR SELECT
TO anon, authenticated
USING (
  (
    is_active = true
    AND status IN ('published', 'ready')
    AND visibility IN ('public', 'age_restricted')
    AND (publish_at IS NULL OR publish_at <= now())
  )
  OR (auth.uid() IS NOT NULL AND uploader_id = auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'moderator')
  )
);

-- ============================================================================
-- 4. Guard claim_video_job so FFmpeg Worker Never Claims Photo Carousels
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
  WHERE coalesce(media_type, 'video') = 'video'
    AND (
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

-- ============================================================================
-- 5. Update get_following_feed & search_public_creators for Wave 5 Fields
-- ============================================================================
DROP FUNCTION IF EXISTS public.get_following_feed(integer, uuid, timestamptz);
CREATE FUNCTION public.get_following_feed(
  p_limit integer DEFAULT 10,
  p_user_id uuid DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL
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
    v.status,
    v.visibility,
    coalesce(v.comments_enabled, true) AS comments_enabled,
    v.pinned_comment_id,
    v.hls_master_url,
    CASE WHEN v.visibility = 'private' THEN NULL ELSE v.share_mp4_url END AS share_mp4_url,
    v.captions_url,
    coalesce(v.media_type, 'video') AS media_type,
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
    AND (p_cursor_created_at IS NULL OR v.created_at < p_cursor_created_at)
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks ub
      WHERE ub.blocker_id = v_viewer
        AND ub.blocked_id = v.uploader_id
    )
  ORDER BY v.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.get_following_feed(integer, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_following_feed(integer, uuid, timestamptz) TO service_role;

DROP FUNCTION IF EXISTS public.search_public_creators(text, integer);
CREATE FUNCTION public.search_public_creators(
  search_query text,
  result_limit integer DEFAULT 20
)
RETURNS TABLE (
  id uuid,
  display_name text,
  avatar_url text,
  bio text,
  tips_enabled boolean,
  is_verified boolean,
  follower_count bigint,
  video_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q text := trim(coalesce(search_query, ''));
  v_escaped text := replace(replace(replace(trim(coalesce(search_query, '')), '\', '\\'), '%', '\%'), '_', '\_');
  v_limit integer := least(greatest(coalesce(result_limit, 20), 1), 30);
  v_viewer uuid := auth.uid();
BEGIN
  IF char_length(v_q) < 1 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.display_name,
    p.avatar_url,
    p.bio,
    coalesce(p.tips_enabled, false) AS tips_enabled,
    coalesce(p.is_verified, false) AS is_verified,
    (SELECT count(*)::bigint FROM public.follows f WHERE f.following_id = p.id) AS follower_count,
    (
      SELECT count(*)::bigint
      FROM public.videos v
      WHERE v.uploader_id = p.id
        AND v.is_active = true
        AND v.status IN ('published', 'ready')
        AND v.visibility IN ('public', 'age_restricted')
        AND (v.publish_at IS NULL OR v.publish_at <= now())
    ) AS video_count
  FROM public.profiles p
  WHERE coalesce(p.is_banned, false) = false
    AND p.display_name IS NOT NULL
    AND (
      p.display_name ILIKE '%' || v_escaped || '%' ESCAPE '\'
      OR similarity(p.display_name, v_q) > 0.25
    )
    AND (
      v_viewer IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.user_blocks ub
        WHERE ub.blocker_id = v_viewer
          AND ub.blocked_id = p.id
      )
    )
  ORDER BY
    CASE WHEN lower(p.display_name) = lower(v_q) THEN 0
         WHEN lower(p.display_name) LIKE lower(v_escaped) || '%' ESCAPE '\' THEN 1
         ELSE 2 END,
    coalesce(p.is_verified, false) DESC,
    similarity(p.display_name, v_q) DESC,
    p.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_public_creators(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_public_creators(text, integer) TO anon, authenticated;

-- ============================================================================
-- 6. Scheduled Publishing Activation & Automated Post-Publish Content Triage
-- ============================================================================
CREATE OR REPLACE FUNCTION public.publish_due_scheduled_videos()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_activated integer := 0;
BEGIN
  UPDATE public.videos
  SET is_active = true
  WHERE publish_at IS NOT NULL
    AND publish_at <= now()
    AND is_active = false
    AND visibility <> 'private'
    AND status IN ('published', 'ready');

  GET DIAGNOSTICS v_activated = ROW_COUNT;
  RETURN v_activated;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_due_scheduled_videos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_due_scheduled_videos() TO service_role;

CREATE OR REPLACE FUNCTION public.run_automated_content_triage(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_is_mod boolean := false;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_auto_approved integer := 0;
  v_flagged integer := 0;
  rec record;
BEGIN
  -- Allow service_role (worker) or admin/moderator
  IF current_user IN ('anon', 'authenticated') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_caller
        AND p.role IN ('admin', 'moderator')
    ) INTO v_is_mod;

    IF NOT v_is_mod THEN
      RAISE EXCEPTION 'Moderator or service_role permissions required';
    END IF;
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
      AND v.reviewed_at IS NULL
      AND v.is_active = true
    ORDER BY v.created_at ASC
    LIMIT v_limit
  LOOP
    IF rec.creator_banned
       OR lower(coalesce(rec.title, '') || ' ' || coalesce(rec.description, '')) ~ '(whatsapp\s*\+?[0-9]{8,}|telegram\.me/|t\.me/|double\s+your\s+money|crypto\s+giveaway|csam|non-consensual)' THEN
      -- Flag suspicious post into the safety reports queue if not already open
      IF NOT EXISTS (
        SELECT 1 FROM public.reports r
        WHERE r.target_type = 'video'
          AND r.target_id = rec.id::text
          AND r.status = 'open'
      ) THEN
        INSERT INTO public.reports (
          public_reference,
          target_type,
          target_id,
          reason,
          details,
          priority,
          status,
          is_anonymous
        )
        VALUES (
          'PS-AUTO-' || upper(substr(replace(rec.id::text, '-', ''), 1, 8)),
          'video',
          rec.id::text,
          'Automated post-publish policy flag',
          'Flagged by automated post-publish triage for moderator review.',
          'P1',
          'open',
          true
        );
        v_flagged := v_flagged + 1;
      END IF;
    ELSIF rec.creator_verified THEN
      -- Trusted verified creators with clean metadata are auto-stamped reviewed
      UPDATE public.videos
      SET reviewed_at = now()
      WHERE id = rec.id
        AND reviewed_at IS NULL;
      v_auto_approved := v_auto_approved + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'auto_approved', v_auto_approved,
    'flagged', v_flagged
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_automated_content_triage(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_automated_content_triage(integer) TO authenticated, service_role;

-- ============================================================================
-- 7. Ensure WebVTT & WebP MIME Types Are Allowed in `videos` Storage Bucket
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage'
      AND table_name = 'buckets'
  ) THEN
    UPDATE storage.buckets
    SET allowed_mime_types = (
      SELECT array_agg(DISTINCT m)
      FROM unnest(
        coalesce(allowed_mime_types, ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp'])
        || ARRAY['text/vtt', 'image/webp']
      ) AS m
    )
    WHERE id = 'videos'
      AND allowed_mime_types IS NOT NULL;
  END IF;
END;
$$;
