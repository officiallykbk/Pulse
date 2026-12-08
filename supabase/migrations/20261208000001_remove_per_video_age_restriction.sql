/*
# Remove Per-Video Age Restriction (Keep Platform-Wide 18+ Entry Gate Only)

1. Convert any legacy `visibility = 'age_restricted'` rows to `'public'`.
2. Simplify `public_select_videos` RLS and `search_public_videos` to `visibility = 'public'`.
*/

UPDATE public.videos
SET visibility = 'public'
WHERE visibility = 'age_restricted';

DROP POLICY IF EXISTS "public_select_videos" ON public.videos;
CREATE POLICY "public_select_videos"
ON public.videos FOR SELECT
TO anon, authenticated
USING (
  (
    is_active = true
    AND status IN ('published', 'ready')
    AND visibility = 'public'
    AND (publish_at IS NULL OR publish_at <= now())
  )
  OR (auth.uid() IS NOT NULL AND uploader_id = auth.uid())
  OR public.is_current_user_moderator()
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
    AND v.visibility = 'public'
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
