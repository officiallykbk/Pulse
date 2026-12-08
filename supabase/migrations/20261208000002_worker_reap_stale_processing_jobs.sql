/*
# Worker Stale Processing Job Reaping

Prevents video jobs from ever being permanently stuck in `status = 'processing'`
once they exhaust `attempt_count >= 3` after repeated worker crashes or timeouts.
*/

CREATE OR REPLACE FUNCTION public.claim_video_job(p_worker_id text)
RETURNS SETOF public.videos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_video_id uuid;
BEGIN
  -- 1. Reap stale processing jobs that have exhausted all retry attempts so status is never stuck at 'processing'
  UPDATE public.videos
  SET status = 'failed',
      error_message = COALESCE(error_message, 'Transcoding timed out after maximum retry attempts'),
      locked_by = NULL,
      locked_at = NULL,
      heartbeat_at = NULL
  WHERE status = 'processing'
    AND COALESCE(heartbeat_at, locked_at) < (NOW() - INTERVAL '15 minutes')
    AND attempt_count >= 3;

  -- Clear abandoned locks on live published raw uploads that exhausted background transcode retries
  UPDATE public.videos
  SET locked_by = NULL,
      locked_at = NULL,
      heartbeat_at = NULL
  WHERE status = 'published'
    AND hls_master_url IS NULL
    AND locked_by IS NOT NULL
    AND COALESCE(heartbeat_at, locked_at) < (NOW() - INTERVAL '15 minutes')
    AND attempt_count >= 3;

  -- 2. Atomically claim next eligible video job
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
