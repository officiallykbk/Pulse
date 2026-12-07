/*
# Wave 2: Following Feed, Creator Search, Trending Tags & Persistent User Blocking

## Summary
1. `public.user_blocks` table with owner-only RLS (`blocker_id = auth.uid()`).
2. Block enforcement in `notify_on_like`, `notify_on_comment`, `notify_on_follow`, and `comments` SELECT RLS.
3. `public.get_following_feed(p_limit, p_user_id, p_cursor_created_at)` returning chronological reels
   from followed creators (excluding blocked accounts) in the exact shape of `get_feed`.
4. `pg_trgm` GIN index on `public.profiles(display_name)` + `public.search_public_creators(search_query, result_limit)`.
5. `public.get_trending_tags(result_limit)` returning top hashtags across active public reels.
*/

-- ============================================================================
-- 1. Persistent User Blocking (`public.user_blocks`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker
  ON public.user_blocks (blocker_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
  ON public.user_blocks (blocked_id);

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_own_user_blocks" ON public.user_blocks;
CREATE POLICY "read_own_user_blocks"
ON public.user_blocks FOR SELECT
TO authenticated
USING (blocker_id = auth.uid());

DROP POLICY IF EXISTS "insert_own_user_blocks" ON public.user_blocks;
CREATE POLICY "insert_own_user_blocks"
ON public.user_blocks FOR INSERT
TO authenticated
WITH CHECK (blocker_id = auth.uid() AND blocked_id <> auth.uid());

DROP POLICY IF EXISTS "delete_own_user_blocks" ON public.user_blocks;
CREATE POLICY "delete_own_user_blocks"
ON public.user_blocks FOR DELETE
TO authenticated
USING (blocker_id = auth.uid());

-- Enforce user_blocks in notification triggers so blocked accounts cannot spam the blocker's Inbox
CREATE OR REPLACE FUNCTION public.notify_on_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
  v_title text;
BEGIN
  SELECT uploader_id, title INTO v_owner, v_title
  FROM public.videos
  WHERE id = NEW.video_id;

  IF v_owner IS NULL OR v_owner = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE ub.blocker_id = v_owner AND ub.blocked_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.recipient_id = v_owner
      AND n.actor_id = NEW.user_id
      AND n.type = 'like'
      AND n.video_id = NEW.video_id
      AND n.created_at > now() - interval '24 hours'
  ) THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, preview_text)
    VALUES (v_owner, NEW.user_id, 'like', NEW.video_id, left(coalesce(v_title, ''), 120));
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_like() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_on_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
  v_parent_author uuid;
BEGIN
  SELECT uploader_id INTO v_owner
  FROM public.videos
  WHERE id = NEW.video_id;

  IF v_owner IS NOT NULL
     AND v_owner <> NEW.user_id
     AND NOT EXISTS (
       SELECT 1 FROM public.user_blocks ub
       WHERE ub.blocker_id = v_owner AND ub.blocked_id = NEW.user_id
     ) THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, comment_id, preview_text)
    VALUES (v_owner, NEW.user_id, 'comment', NEW.video_id, NEW.id, left(coalesce(NEW.text, ''), 140));
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT user_id INTO v_parent_author
    FROM public.comments
    WHERE id = NEW.parent_id;

    IF v_parent_author IS NOT NULL
       AND v_parent_author <> NEW.user_id
       AND (v_owner IS NULL OR v_parent_author <> v_owner)
       AND NOT EXISTS (
         SELECT 1 FROM public.user_blocks ub
         WHERE ub.blocker_id = v_parent_author AND ub.blocked_id = NEW.user_id
       ) THEN
      INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, comment_id, preview_text)
      VALUES (v_parent_author, NEW.user_id, 'reply', NEW.video_id, NEW.id, left(coalesce(NEW.text, ''), 140));
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_comment() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_on_follow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.following_id IS NOT NULL
     AND NEW.following_id <> NEW.follower_id
     AND NOT EXISTS (
       SELECT 1 FROM public.user_blocks ub
       WHERE ub.blocker_id = NEW.following_id AND ub.blocked_id = NEW.follower_id
     ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_id = NEW.following_id
        AND n.actor_id = NEW.follower_id
        AND n.type = 'follow'
        AND n.created_at > now() - interval '24 hours'
    ) THEN
      INSERT INTO public.notifications (recipient_id, actor_id, type)
      VALUES (NEW.following_id, NEW.follower_id, 'follow');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_follow() FROM PUBLIC, anon, authenticated;

-- Hide blocked users' comments from the blocker (replace any prior permissive SELECT policy)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'comments'
      AND cmd = 'SELECT'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.comments', r.policyname);
  END LOOP;
END;
$$;

CREATE POLICY "read_comments_respecting_blocks"
ON public.comments FOR SELECT
TO anon, authenticated
USING (
  auth.uid() IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE ub.blocker_id = auth.uid()
      AND ub.blocked_id = comments.user_id
  )
);

-- ============================================================================
-- 2. Isolated Following Feed RPC (`public.get_following_feed`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_following_feed(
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
    v.is_active,
    v.status,
    v.visibility,
    coalesce(v.comments_enabled, true) AS comments_enabled,
    v.pinned_comment_id,
    v.hls_master_url,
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

-- ============================================================================
-- 3. Creator Search (`pg_trgm` GIN Index + `search_public_creators` RPC)
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_profiles_display_name_trgm
  ON public.profiles USING gin (display_name gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.search_public_creators(
  search_query text,
  result_limit integer DEFAULT 20
)
RETURNS TABLE (
  id uuid,
  display_name text,
  avatar_url text,
  bio text,
  tips_enabled boolean,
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
    (SELECT count(*)::bigint FROM public.follows f WHERE f.following_id = p.id) AS follower_count,
    (
      SELECT count(*)::bigint
      FROM public.videos v
      WHERE v.uploader_id = p.id
        AND v.is_active = true
        AND v.status IN ('published', 'ready')
        AND v.visibility IN ('public', 'age_restricted')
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
    similarity(p.display_name, v_q) DESC,
    p.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_public_creators(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_public_creators(text, integer) TO anon, authenticated;

-- ============================================================================
-- 4. Trending Hashtags RPC (`public.get_trending_tags`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_trending_tags(result_limit integer DEFAULT 12)
RETURNS TABLE (
  tag text,
  video_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    lower(trim(t.tag_elem)) AS tag,
    count(*)::bigint AS video_count
  FROM public.videos v
  CROSS JOIN LATERAL unnest(coalesce(v.tags, '{}'::text[])) AS t(tag_elem)
  WHERE v.is_active = true
    AND v.status IN ('published', 'ready')
    AND v.visibility IN ('public', 'age_restricted')
    AND trim(t.tag_elem) <> ''
  GROUP BY lower(trim(t.tag_elem))
  ORDER BY count(*) DESC, lower(trim(t.tag_elem)) ASC
  LIMIT least(greatest(coalesce(result_limit, 12), 1), 30);
$$;

REVOKE ALL ON FUNCTION public.get_trending_tags(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trending_tags(integer) TO anon, authenticated;
