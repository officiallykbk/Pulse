/*
# Personalized & Diversified Feed Algorithm (Phase 1)

## Overview
Replaces static reverse-chronological feed delivery with a multi-signal,
session-seeded recommendation engine:
1. Adds ranking & retention columns to `public.videos`:
   `impression_count`, `completion_count`, `skip_count`, `save_count`,
   `quality_score`, `trending_score`, plus composite ranking index.
2. Creates `public.user_tag_affinities` (RLS-enforced owner-only) for durable
   signed-in interest profiles.
3. Adds `public.compute_video_quality_score(...)` (Bayesian-smoothed quality
   scoring) and `public.refresh_video_ranking_scores(...)` (time-decayed
   velocity + cold-start exploration boost).
4. Adds `public.get_personalized_feed(...)` RPC (`SECURITY INVOKER`) supporting
   both anonymous guests (ephemeral session seed + client-passed affinity tags)
   and signed-in users (follows + durable affinities + watch-history
   suppression), with graceful demoted recycling when a small catalog is
   exhausted.
*/

-- 1. Ranking & retention metrics on public.videos
ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS impression_count integer NOT NULL DEFAULT 0 CHECK (impression_count >= 0),
  ADD COLUMN IF NOT EXISTS completion_count integer NOT NULL DEFAULT 0 CHECK (completion_count >= 0),
  ADD COLUMN IF NOT EXISTS skip_count integer NOT NULL DEFAULT 0 CHECK (skip_count >= 0),
  ADD COLUMN IF NOT EXISTS save_count integer NOT NULL DEFAULT 0 CHECK (save_count >= 0),
  ADD COLUMN IF NOT EXISTS quality_score real NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS trending_score real NOT NULL DEFAULT 0.5;

CREATE INDEX IF NOT EXISTS idx_videos_feed_ranking
  ON public.videos (trending_score DESC, quality_score DESC, created_at DESC)
  WHERE is_active = true AND status IN ('published', 'ready') AND visibility = 'public';

-- 2. Durable user tag affinities (signed-in users only, strict owner RLS)
CREATE TABLE IF NOT EXISTS public.user_tag_affinities (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tag text NOT NULL,
  affinity_score real NOT NULL DEFAULT 1.0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tag)
);

ALTER TABLE public.user_tag_affinities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_own_tag_affinities" ON public.user_tag_affinities;
CREATE POLICY "read_own_tag_affinities" ON public.user_tag_affinities
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "insert_own_tag_affinities" ON public.user_tag_affinities;
CREATE POLICY "insert_own_tag_affinities" ON public.user_tag_affinities
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "update_own_tag_affinities" ON public.user_tag_affinities;
CREATE POLICY "update_own_tag_affinities" ON public.user_tag_affinities
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "delete_own_tag_affinities" ON public.user_tag_affinities;
CREATE POLICY "delete_own_tag_affinities" ON public.user_tag_affinities
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_user_tag_affinities_top
  ON public.user_tag_affinities (user_id, affinity_score DESC);

-- 3. Bayesian-smoothed quality score helper
CREATE OR REPLACE FUNCTION public.compute_video_quality_score(
  p_views integer,
  p_likes integer,
  p_comments integer,
  p_shares integer,
  p_saves integer,
  p_completions integer,
  p_skips integer
)
RETURNS real
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT least(
    10.0::real,
    greatest(
      0.05::real,
      (
        (25.0 * 0.5)
        + (3.0 * greatest(coalesce(p_completions, 0), 0))
        + (4.0 * greatest(coalesce(p_shares, 0), 0))
        + (3.5 * greatest(coalesce(p_saves, 0), 0))
        + (2.5 * greatest(coalesce(p_comments, 0), 0))
        + (1.5 * greatest(coalesce(p_likes, 0), 0))
        - (2.5 * greatest(coalesce(p_skips, 0), 0))
      )::real / (25.0 + greatest(coalesce(p_views, 0), coalesce(p_completions, 0) + coalesce(p_skips, 0), 0))::real
    )
  );
$$;

-- 4. Refresh quality_score & time-decayed trending_score (callable by worker or cron)
CREATE OR REPLACE FUNCTION public.refresh_video_ranking_scores(p_video_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.videos v
  SET
    quality_score = public.compute_video_quality_score(
      v.view_count,
      v.like_count,
      v.comment_count,
      v.share_count,
      v.save_count,
      v.completion_count,
      v.skip_count
    ),
    trending_score = (
      public.compute_video_quality_score(
        v.view_count,
        v.like_count,
        v.comment_count,
        v.share_count,
        v.save_count,
        v.completion_count,
        v.skip_count
      )
      * exp(-0.693 * greatest(extract(epoch FROM (now() - v.created_at)) / 3600.0, 0.0) / 36.0)
      + CASE
          WHEN v.impression_count < 50
            AND v.created_at > now() - interval '48 hours'
          THEN 0.45 * (1.0 - (v.impression_count::real / 50.0))
          ELSE 0.0
        END
    )::real
  WHERE (p_video_id IS NULL OR v.id = p_video_id)
    AND v.is_active = true
    AND v.status IN ('published', 'ready');
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_video_ranking_scores(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_video_ranking_scores(uuid) TO service_role;

-- 5. Multi-bucket, session-seeded personalized feed RPC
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
  -- Merge durable user_tag_affinities for signed-in users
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
    FROM public.videos v
    WHERE v.is_active = true
      AND v.status IN ('published', 'ready')
      AND v.visibility = 'public'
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

REVOKE ALL ON FUNCTION public.get_personalized_feed(text, integer, uuid[], text[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_personalized_feed(text, integer, uuid[], text[], text[]) TO anon, authenticated;
