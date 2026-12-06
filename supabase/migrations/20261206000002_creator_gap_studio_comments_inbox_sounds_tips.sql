/*
# Creator Gap Phases 1–5: Studio Insights, Comment Controls, Activity Inbox, Bio Links/Sounds & MoMo Tipping

## Summary
1. Phase 1 (Creator Studio): Read-only SECURITY DEFINER RPCs (`get_creator_studio_overview`,
   `get_creator_video_insights`) surfacing impressions, completion %, saves, shares, and
   discovery boost eligibility from existing `feed_served` and `video_stats` tables.
2. Phase 2 (Comment Controls): `videos.comments_enabled`, `videos.pinned_comment_id`,
   creator delete permissions on own videos' comments, and `creator_liked` in `get_comment_reactions`.
3. Phase 3 (Activity Inbox): `public.notifications` table, RLS, triggers on likes/comments/follows/tips,
   `get_unread_notification_count()`, and `mark_notifications_read()`.
4. Phase 4 (Bio Link & Sounds): `profiles.external_url` and `videos.audio_title`.
5. Phase 5 (MoMo Dash Tipping): `profiles.tips_enabled`, `public.creator_tips` (service_role write only),
   and `public.creator_payout_profiles` (owner-only RLS).
*/

-- ============================================================================
-- 1. Additive Schema Columns (Videos & Profiles)
-- ============================================================================
ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS comments_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pinned_comment_id uuid REFERENCES public.comments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS audio_title text;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS external_url text,
  ADD COLUMN IF NOT EXISTS tips_enabled boolean NOT NULL DEFAULT false;

-- ============================================================================
-- 2. Phase 2: Creator Comment Controls, Pinning & "Liked by Creator"
-- ============================================================================
DROP POLICY IF EXISTS "insert_own_comment" ON public.comments;
CREATE POLICY "insert_own_comment"
ON public.comments FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() = user_id
  AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.is_banned = true
  )
  AND EXISTS (
    SELECT 1 FROM public.videos v
    WHERE v.id = video_id
      AND v.comments_enabled = true
  )
);

DROP POLICY IF EXISTS "delete_own_or_admin_comment" ON public.comments;
CREATE POLICY "delete_own_or_admin_comment"
ON public.comments FOR DELETE
TO authenticated
USING (
  auth.uid() = user_id
  OR EXISTS (
    SELECT 1 FROM public.videos v
    WHERE v.id = comments.video_id
      AND v.uploader_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'moderator')
  )
);

DROP FUNCTION IF EXISTS public.get_comment_reactions(uuid[]);
CREATE FUNCTION public.get_comment_reactions(comment_ids uuid[])
RETURNS TABLE (
  comment_id uuid,
  helpful_count bigint,
  viewer_liked boolean,
  creator_liked boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF comment_ids IS NULL OR cardinality(comment_ids) > 50 THEN
    RAISE EXCEPTION 'At most 50 comment IDs may be requested';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    count(cl.user_id)::bigint,
    coalesce(bool_or(cl.user_id = auth.uid()), false),
    coalesce(bool_or(v.uploader_id IS NOT NULL AND cl.user_id = v.uploader_id), false)
  FROM public.comments c
  JOIN public.videos v ON v.id = c.video_id
  LEFT JOIN public.comment_likes cl ON cl.comment_id = c.id
  WHERE c.id = ANY(comment_ids)
  GROUP BY c.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_comment_reactions(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_comment_reactions(uuid[]) TO anon, authenticated;

-- ============================================================================
-- 3. Phase 3: Activity Inbox Notifications
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('like', 'comment', 'reply', 'follow', 'tip', 'moderation')),
  video_id uuid REFERENCES public.videos(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES public.comments(id) ON DELETE CASCADE,
  preview_text text,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_recent
  ON public.notifications (recipient_id, is_read, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_own_notifications" ON public.notifications;
CREATE POLICY "read_own_notifications"
ON public.notifications FOR SELECT
TO authenticated
USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS "mark_own_notifications_read" ON public.notifications;
CREATE POLICY "mark_own_notifications_read"
ON public.notifications FOR UPDATE
TO authenticated
USING (recipient_id = auth.uid())
WITH CHECK (recipient_id = auth.uid());

DROP POLICY IF EXISTS "delete_own_notifications" ON public.notifications;
CREATE POLICY "delete_own_notifications"
ON public.notifications FOR DELETE
TO authenticated
USING (recipient_id = auth.uid());

-- Trigger: notify creator on like (deduped within 24h per actor+video)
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
DROP TRIGGER IF EXISTS trg_notify_on_like ON public.likes;
CREATE TRIGGER trg_notify_on_like
  AFTER INSERT ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_like();

-- Trigger: notify video creator on comment & parent author on reply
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

  IF v_owner IS NOT NULL AND v_owner <> NEW.user_id THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, comment_id, preview_text)
    VALUES (v_owner, NEW.user_id, 'comment', NEW.video_id, NEW.id, left(coalesce(NEW.text, ''), 140));
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT user_id INTO v_parent_author
    FROM public.comments
    WHERE id = NEW.parent_id;

    IF v_parent_author IS NOT NULL
       AND v_parent_author <> NEW.user_id
       AND (v_owner IS NULL OR v_parent_author <> v_owner) THEN
      INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, comment_id, preview_text)
      VALUES (v_parent_author, NEW.user_id, 'reply', NEW.video_id, NEW.id, left(coalesce(NEW.text, ''), 140));
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_comment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_on_comment ON public.comments;
CREATE TRIGGER trg_notify_on_comment
  AFTER INSERT ON public.comments
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_comment();

-- Trigger: notify creator on follow
CREATE OR REPLACE FUNCTION public.notify_on_follow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.following_id IS NOT NULL AND NEW.following_id <> NEW.follower_id THEN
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
DROP TRIGGER IF EXISTS trg_notify_on_follow ON public.follows;
CREATE TRIGGER trg_notify_on_follow
  AFTER INSERT ON public.follows
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_follow();

CREATE OR REPLACE FUNCTION public.get_unread_notification_count()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::integer
  FROM public.notifications
  WHERE recipient_id = auth.uid()
    AND is_read = false;
$$;

REVOKE ALL ON FUNCTION public.get_unread_notification_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_notification_count() TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_ids uuid[] DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM public.notifications
  WHERE recipient_id = auth.uid()
    AND created_at < now() - interval '90 days';

  IF p_ids IS NULL THEN
    UPDATE public.notifications
    SET is_read = true
    WHERE recipient_id = auth.uid()
      AND is_read = false;
  ELSE
    UPDATE public.notifications
    SET is_read = true
    WHERE recipient_id = auth.uid()
      AND id = ANY(p_ids);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_notifications_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(uuid[]) TO authenticated;

-- ============================================================================
-- 4. Phase 5: MoMo Creator Tipping ("Dash Creator") & Payout Profiles
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.creator_payout_profiles (
  user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  momo_network text NOT NULL CHECK (momo_network IN ('MTN', 'VODAFONE', 'AIRTELTIGO')),
  momo_number text NOT NULL,
  account_name text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.creator_payout_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_own_payout_profile" ON public.creator_payout_profiles;
CREATE POLICY "read_own_payout_profile"
ON public.creator_payout_profiles FOR SELECT
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "insert_own_payout_profile" ON public.creator_payout_profiles;
CREATE POLICY "insert_own_payout_profile"
ON public.creator_payout_profiles FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "update_own_payout_profile" ON public.creator_payout_profiles;
CREATE POLICY "update_own_payout_profile"
ON public.creator_payout_profiles FOR UPDATE
TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.creator_tips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipper_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  creator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id uuid REFERENCES public.videos(id) ON DELETE SET NULL,
  currency text NOT NULL DEFAULT 'GHS',
  gross_amount_pesewas integer NOT NULL CHECK (gross_amount_pesewas > 0),
  platform_fee_pesewas integer NOT NULL DEFAULT 0 CHECK (platform_fee_pesewas >= 0),
  net_amount_pesewas integer NOT NULL CHECK (net_amount_pesewas >= 0),
  payment_provider text NOT NULL CHECK (payment_provider IN ('moolre', 'paystack', 'stripe')),
  payment_reference text NOT NULL UNIQUE,
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_creator_tips_creator_recent
  ON public.creator_tips (creator_id, created_at DESC);

ALTER TABLE public.creator_tips ENABLE ROW LEVEL SECURITY;

-- Deliberately NO client INSERT/UPDATE/DELETE policies on creator_tips:
-- only verifypayment (service_role) writes verified tips.
DROP POLICY IF EXISTS "read_own_creator_tips" ON public.creator_tips;
CREATE POLICY "read_own_creator_tips"
ON public.creator_tips FOR SELECT
TO authenticated
USING (
  creator_id = auth.uid()
  OR tipper_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.role IN ('admin', 'moderator')
  )
);

CREATE OR REPLACE FUNCTION public.notify_on_tip()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount_label text;
BEGIN
  IF NEW.creator_id IS NOT NULL AND NEW.creator_id IS DISTINCT FROM NEW.tipper_id THEN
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
DROP TRIGGER IF EXISTS trg_notify_on_tip ON public.creator_tips;
CREATE TRIGGER trg_notify_on_tip
  AFTER INSERT ON public.creator_tips
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_tip();

-- ============================================================================
-- 5. Phase 1: Creator Studio Overview & Per-Video Insights RPCs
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
  v_followers bigint := 0;
  v_total_views bigint := 0;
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
    AND created_at >= now() - make_interval(days => v_days);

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
  window_videos AS (
    SELECT * FROM my_videos
    WHERE created_at >= now() - make_interval(days => v_days)
  )
  SELECT
    coalesce(sum(mv.views), 0)::bigint,
    jsonb_build_object(
      'days', v_days,
      'video_count', (SELECT count(*) FROM my_videos),
      'followers', v_followers,
      'impressions', coalesce(sum(wv.impressions), 0),
      'views', coalesce(sum(wv.views), 0),
      'completes', coalesce(sum(wv.completes), 0),
      'avg_completion_rate', CASE
        WHEN coalesce(sum(wv.impressions), 0) > 0
        THEN round((coalesce(sum(wv.completes), 0)::numeric / sum(wv.impressions)::numeric), 4)
        ELSE 0
      END,
      'likes', coalesce(sum(wv.likes), 0),
      'saves', coalesce(sum(wv.saves), 0),
      'shares', coalesce(sum(wv.shares), 0),
      'comments', coalesce(sum(wv.comments), 0),
      'tips_net_pesewas', v_tips_net,
      'tips_count', v_tips_count,
      'small_creator_boost_active', (coalesce(sum(mv.views), 0) < 20)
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
              WHEN mv2.impressions > 0 THEN round((mv2.completes::numeric / mv2.impressions::numeric), 4)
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
  INTO v_total_views, v_summary, v_videos
  FROM my_videos mv
  LEFT JOIN window_videos wv ON wv.id = mv.id;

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
      WHEN v_row.impressions > 0 THEN round((v_row.completes::numeric / v_row.impressions::numeric), 4)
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
