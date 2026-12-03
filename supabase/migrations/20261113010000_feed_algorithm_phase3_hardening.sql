/*
# Personalized Feed Algorithm — Phase 3 & Production Hardening

## Overview
Closes the server-side feedback loop and hardens `get_personalized_feed` for
large catalogs (O(1) bounded candidate retrieval):
1. Replaces the full-table scan in `get_personalized_feed` with an indexed,
   bounded `UNION` candidate pool (~185 candidates max across Trending,
   Affinity Tags, Followed Creators, and Cold-Start Exploration, plus a
   small fallback slice for small/exhausted catalogs).
2. Updates `increment_view_count(uuid)` to also increment `impression_count`
   on fresh 24h views.
3. Adds trigger functions on `likes`, `saved_videos`, and
   `video_viewing_insights` to maintain `videos.save_count`,
   `videos.completion_count`, `videos.skip_count`, and
   `public.user_tag_affinities` automatically with zero extra client calls.
*/

-- 1. Helper to upsert user_tag_affinities for a given user and video
CREATE OR REPLACE FUNCTION public.bump_user_tag_affinity(
  p_user_id uuid,
  p_video_id uuid,
  p_delta real
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tags text[];
  v_tag text;
BEGIN
  IF p_user_id IS NULL OR p_video_id IS NULL THEN
    RETURN;
  END IF;

  SELECT tags INTO v_tags
  FROM public.videos
  WHERE id = p_video_id;

  IF v_tags IS NULL OR array_length(v_tags, 1) IS NULL THEN
    RETURN;
  END IF;

  FOREACH v_tag IN ARRAY v_tags[1:8]
  LOOP
    v_tag := lower(trim(v_tag));
    IF v_tag <> '' THEN
      INSERT INTO public.user_tag_affinities (user_id, tag, affinity_score, updated_at)
      VALUES (p_user_id, v_tag, least(25.0::real, greatest(0.1::real, p_delta)), now())
      ON CONFLICT (user_id, tag) DO UPDATE SET
        affinity_score = least(25.0::real, greatest(0.1::real, public.user_tag_affinities.affinity_score + p_delta)),
        updated_at = now();
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.bump_user_tag_affinity(uuid, uuid, real) FROM PUBLIC;

-- 2. Trigger: likes -> boost user_tag_affinities (+1.0)
CREATE OR REPLACE FUNCTION public.on_like_feed_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.bump_user_tag_affinity(NEW.user_id, NEW.video_id, 1.0::real);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.on_like_feed_signal() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_like_feed_signal ON public.likes;
CREATE TRIGGER trg_like_feed_signal
AFTER INSERT ON public.likes
FOR EACH ROW
EXECUTE FUNCTION public.on_like_feed_signal();

-- 3. Trigger: saved_videos -> update videos.save_count + user_tag_affinities (+1.2)
CREATE OR REPLACE FUNCTION public.on_saved_video_insert_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET save_count = save_count + 1
  WHERE id = NEW.video_id;

  PERFORM public.bump_user_tag_affinity(NEW.user_id, NEW.video_id, 1.2::real);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.on_saved_video_delete_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos
  SET save_count = greatest(save_count - 1, 0)
  WHERE id = OLD.video_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.on_saved_video_insert_signal() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.on_saved_video_delete_signal() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_saved_video_insert_signal ON public.saved_videos;
CREATE TRIGGER trg_saved_video_insert_signal
AFTER INSERT ON public.saved_videos
FOR EACH ROW
EXECUTE FUNCTION public.on_saved_video_insert_signal();

DROP TRIGGER IF EXISTS trg_saved_video_delete_signal ON public.saved_videos;
CREATE TRIGGER trg_saved_video_delete_signal
AFTER DELETE ON public.saved_videos
FOR EACH ROW
EXECUTE FUNCTION public.on_saved_video_delete_signal();

-- 4. Trigger: video_viewing_insights -> completion_count, skip_count & affinity
CREATE OR REPLACE FUNCTION public.on_viewing_insight_feed_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.completed THEN
      UPDATE public.videos SET completion_count = completion_count + 1 WHERE id = NEW.video_id;
      PERFORM public.bump_user_tag_affinity(NEW.user_id, NEW.video_id, 0.8::real);
    ELSIF NEW.skipped THEN
      UPDATE public.videos SET skip_count = skip_count + 1 WHERE id = NEW.video_id;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.completed AND NOT OLD.completed THEN
      UPDATE public.videos SET completion_count = completion_count + 1 WHERE id = NEW.video_id;
      PERFORM public.bump_user_tag_affinity(NEW.user_id, NEW.video_id, 0.8::real);
    END IF;
    IF NEW.skipped AND NOT OLD.skipped THEN
      UPDATE public.videos SET skip_count = skip_count + 1 WHERE id = NEW.video_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.on_viewing_insight_feed_signal() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_viewing_insight_feed_signal ON public.video_viewing_insights;
CREATE TRIGGER trg_viewing_insight_feed_signal
AFTER INSERT OR UPDATE ON public.video_viewing_insights
FOR EACH ROW
EXECUTE FUNCTION public.on_viewing_insight_feed_signal();

-- 5. Update increment_view_count to also bump impression_count on fresh 24h views
CREATE OR REPLACE FUNCTION public.increment_view_count(video_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_recent boolean;
BEGIN
  IF v_viewer IS NULL THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.video_views v
    WHERE v.video_id = increment_view_count.video_id
      AND v.viewer_id = v_viewer
      AND v.viewed_at > now() - interval '24 hours'
  ) INTO v_recent;

  INSERT INTO public.video_views (video_id, viewer_id)
  VALUES (increment_view_count.video_id, v_viewer)
  ON CONFLICT (video_id, viewer_id) DO UPDATE
    SET viewed_at = now();

  IF NOT v_recent THEN
    UPDATE public.videos
    SET
      view_count = view_count + 1,
      impression_count = impression_count + 1
    WHERE id = increment_view_count.video_id;
  END IF;
END;
$$;

-- 6. Hardened O(1) bounded-candidate get_personalized_feed RPC
CREATE OR REPLACE FUNCTION public.get_personalized_feed(
  p_session_seed text,
  p_limit integer DEFAULT 10,
  p_exclude_video_ids uuid[] DEFAULT '{}',
  p_affinity_tags text[] DEFAULT '{}',
  p_affinity_categories text[] DEFAULT '{}'
)
RETURNS TABLE (
  id uuid,
  title text,
  description text,
  video_url text,
  thumbnail_url text,
  duration_seconds integer,
  uploader_id uuid,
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
  feed_bucket text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_viewer uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 30);
  v_seed text := coalesce(nullif(trim(p_session_seed), ''), 'pulse-default');
  v_excluded uuid[] := coalesce(p_exclude_video_ids, '{}');
  v_tags text[] := coalesce(p_affinity_tags, '{}');
  v_categories text[] := coalesce(p_affinity_categories, '{}');
  v_db_tags text[] := '{}';
BEGIN
  IF v_viewer IS NOT NULL THEN
    SELECT coalesce(array_agg(uta.tag ORDER BY uta.affinity_score DESC), '{}')
    INTO v_db_tags
    FROM (
      SELECT tag, affinity_score
      FROM public.user_tag_affinities
      WHERE user_id = v_viewer
      ORDER BY affinity_score DESC
      LIMIT 10
    ) uta;

    v_tags := (
      SELECT coalesce(array_agg(DISTINCT t), '{}')
      FROM unnest(v_tags || v_db_tags) AS t
      WHERE t IS NOT NULL AND t <> ''
    );
  END IF;

  RETURN QUERY
  WITH viewer_follows AS (
    SELECT f.following_id
    FROM public.follows f
    WHERE v_viewer IS NOT NULL AND f.follower_id = v_viewer
  ),
  viewer_seen AS (
    SELECT vwp.video_id
    FROM public.video_watch_progress vwp
    WHERE v_viewer IS NOT NULL
      AND vwp.user_id = v_viewer
      AND (vwp.completed = true OR vwp.updated_at > now() - interval '7 days')
  ),
  -- Bounded multi-bucket candidate generation (avoids full-table scans at scale)
  candidate_pool AS (
    (
      -- Bucket 1: Top indexed trending/quality videos
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility = 'public'
      ORDER BY v.trending_score DESC, v.quality_score DESC, v.created_at DESC
      LIMIT 60
    )
    UNION
    (
      -- Bucket 2: Tag-matched affinity candidates (uses GIN idx_videos_tags)
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility = 'public'
        AND array_length(v_tags, 1) > 0
        AND v.tags && v_tags
      ORDER BY v.trending_score DESC, v.created_at DESC
      LIMIT 50
    )
    UNION
    (
      -- Bucket 3: Followed creators
      SELECT v.id
      FROM public.videos v
      JOIN viewer_follows vf ON vf.following_id = v.uploader_id
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility = 'public'
      ORDER BY v.created_at DESC
      LIMIT 40
    )
    UNION
    (
      -- Bucket 4: Cold-start exploration (<50 impressions in last 48h)
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility = 'public'
        AND v.impression_count < 50
        AND v.created_at > now() - interval '48 hours'
      ORDER BY v.created_at DESC
      LIMIT 35
    )
    UNION
    (
      -- Bucket 5: Recent fallback slice to guarantee non-empty pool on tiny catalogs
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility = 'public'
      ORDER BY v.created_at DESC
      LIMIT 30
    )
  ),
  scored_candidates AS (
    SELECT
      v.id,
      v.title,
      v.description,
      v.video_url,
      v.thumbnail_url,
      v.duration_seconds,
      v.uploader_id,
      v.is_active,
      v.status::text,
      v.visibility::text,
      v.hls_master_url,
      v.category,
      v.tags,
      v.view_count,
      v.like_count,
      v.comment_count,
      v.share_count,
      v.created_at,
      v.quality_score,
      v.trending_score,
      (v.id = ANY(v_excluded) OR EXISTS (SELECT 1 FROM viewer_seen vs WHERE vs.video_id = v.id)) AS is_seen,
      (
        CASE
          WHEN EXISTS (SELECT 1 FROM viewer_follows vf WHERE vf.following_id = v.uploader_id)
            OR (array_length(v_tags, 1) > 0 AND v.tags && v_tags)
            OR (array_length(v_categories, 1) > 0 AND v.category = ANY(v_categories))
          THEN 'affinity'
          WHEN v.impression_count < 50 AND v.created_at > now() - interval '48 hours'
          THEN 'cold_start'
          WHEN v.trending_score >= 0.65
          THEN 'trending'
          ELSE 'wildcard'
        END
      ) AS feed_bucket,
      (
        (0.35 * v.trending_score)
        + (0.25 * v.quality_score)
        + (CASE WHEN EXISTS (SELECT 1 FROM viewer_follows vf WHERE vf.following_id = v.uploader_id) THEN 1.20 ELSE 0.0 END)
        + (CASE WHEN array_length(v_tags, 1) > 0 AND v.tags && v_tags THEN 0.85 ELSE 0.0 END)
        + (CASE WHEN array_length(v_categories, 1) > 0 AND v.category = ANY(v_categories) THEN 0.45 ELSE 0.0 END)
        + (CASE
             WHEN v.impression_count < 50 AND v.created_at > now() - interval '48 hours'
             THEN 0.55 * (1.0 - (v.impression_count::real / 50.0))
             ELSE 0.0
           END)
        + ((((hashtext(v_seed || ':' || v.id::text) & 2147483647)::real / 2147483647.0) - 0.5) * 0.35)
      ) AS raw_score
    FROM candidate_pool cp
    JOIN public.videos v ON v.id = cp.id
  )
  SELECT
    sc.id,
    sc.title,
    sc.description,
    sc.video_url,
    sc.thumbnail_url,
    sc.duration_seconds,
    sc.uploader_id,
    sc.is_active,
    sc.status,
    sc.visibility,
    sc.hls_master_url,
    sc.category,
    sc.tags,
    sc.view_count,
    sc.like_count,
    sc.comment_count,
    sc.share_count,
    sc.created_at,
    sc.quality_score,
    sc.trending_score,
    CASE WHEN sc.is_seen THEN 'recycled' ELSE sc.feed_bucket END AS feed_bucket
  FROM scored_candidates sc
  ORDER BY
    sc.is_seen ASC,
    sc.raw_score DESC,
    sc.created_at DESC
  LIMIT v_limit;
END;
$$;
