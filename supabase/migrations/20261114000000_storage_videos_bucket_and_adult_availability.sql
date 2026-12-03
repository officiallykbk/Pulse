/*
# Videos storage policies and adult availability alignment

1. Storage
- Ensures the `videos` bucket exists with 100MB object size limit.
- Creates public SELECT policy on `storage.objects` for `videos` bucket so video players and thumbnails load.
- Creates INSERT/UPDATE/DELETE policies on `storage.objects` for `videos` bucket allowing direct and proxy uploads.

2. Adult Level Visibility Alignment
- Updates `public_select_videos` policy on `videos` table to allow both `public` and `age_restricted` content.
- Updates `search_public_videos` function to index and return both `public` and `age_restricted` content.
- Updates `get_personalized_feed` function to rank and serve both `public` and `age_restricted` content.
- Updates partial indexes to include `visibility IN ('public', 'age_restricted')`.
*/

-- 1. Storage bucket & policies
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'videos',
  'videos',
  true,
  104857600,
  ARRAY['video/mp4', 'video/webm', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 104857600,
  allowed_mime_types = ARRAY['video/mp4', 'video/webm', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "public_read_videos" ON storage.objects;
CREATE POLICY "public_read_videos" ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'videos');

DROP POLICY IF EXISTS "allow_upload_videos" ON storage.objects;
CREATE POLICY "allow_upload_videos" ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (bucket_id = 'videos');

DROP POLICY IF EXISTS "allow_update_videos" ON storage.objects;
CREATE POLICY "allow_update_videos" ON storage.objects FOR UPDATE
  TO anon, authenticated
  USING (bucket_id = 'videos')
  WITH CHECK (bucket_id = 'videos');

DROP POLICY IF EXISTS "allow_delete_videos" ON storage.objects;
CREATE POLICY "allow_delete_videos" ON storage.objects FOR DELETE
  TO anon, authenticated
  USING (bucket_id = 'videos');

-- 2. Videos table RLS
DROP POLICY IF EXISTS "public_select_videos" ON videos;
CREATE POLICY "public_select_videos"
ON videos FOR SELECT
TO anon, authenticated
USING (
  (is_active = true AND status IN ('published', 'ready') AND visibility IN ('public', 'age_restricted'))
  OR (auth.uid() IS NOT NULL AND uploader_id = auth.uid())
  OR (EXISTS (
    SELECT 1 FROM profiles 
    WHERE profiles.id = auth.uid() 
      AND profiles.role IN ('admin', 'moderator')
  ))
);

-- 3. Update search_public_videos function
CREATE OR REPLACE FUNCTION public.search_public_videos(search_query text, result_limit integer DEFAULT 30)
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

-- 4. Update get_personalized_feed function
CREATE OR REPLACE FUNCTION public.get_personalized_feed(
  p_session_seed text,
  p_limit integer DEFAULT 10,
  p_exclude_video_ids uuid[] DEFAULT '{}'::uuid[],
  p_affinity_tags text[] DEFAULT '{}'::text[],
  p_affinity_categories text[] DEFAULT '{}'::text[]
)
RETURNS TABLE(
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
  created_at timestamp with time zone,
  quality_score real,
  trending_score real,
  feed_bucket text
)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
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
  candidate_pool AS (
    (
      -- Bucket 1: Top indexed trending/quality videos
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility IN ('public', 'age_restricted')
      ORDER BY v.trending_score DESC, v.quality_score DESC, v.created_at DESC
      LIMIT 60
    )
    UNION
    (
      -- Bucket 2: Tag-matched affinity candidates (uses GIN idx_videos_tags)
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility IN ('public', 'age_restricted')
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
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility IN ('public', 'age_restricted')
      ORDER BY v.created_at DESC
      LIMIT 40
    )
    UNION
    (
      -- Bucket 4: Cold-start exploration (<50 impressions in last 48h)
      SELECT v.id
      FROM public.videos v
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility IN ('public', 'age_restricted')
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
      WHERE v.is_active = true AND v.status IN ('published', 'ready') AND v.visibility IN ('public', 'age_restricted')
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
$function$;

-- 5. Update index predicates
DROP INDEX IF EXISTS idx_videos_public_feed;
CREATE INDEX idx_videos_public_feed
  ON videos(created_at DESC)
  WHERE is_active = true AND status IN ('published', 'ready') AND visibility IN ('public', 'age_restricted');

DROP INDEX IF EXISTS idx_videos_feed_ranking;
CREATE INDEX idx_videos_feed_ranking
  ON public.videos (trending_score DESC, quality_score DESC, created_at DESC)
  WHERE is_active = true AND status IN ('published', 'ready') AND visibility IN ('public', 'age_restricted');
