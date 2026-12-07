/*
# Wave 3: Watermarked Share MP4 & Native WebVTT Captions

## Summary
1. Additive columns on `public.videos`:
   - `share_mp4_url text`: Low-bitrate 360p H.264 watermarked MP4 for WhatsApp/device sharing (non-private videos only).
   - `captions_url text`: Optional WebVTT (`.vtt`) captions track URL rendered via native `<track>`.
2. Privacy Gate trigger `trg_guard_private_share_mp4`:
   - Automatically nullifies `share_mp4_url` whenever `visibility = 'private'` (on INSERT or UPDATE),
     guaranteeing private reels never expose a public watermarked download.
*/

ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS share_mp4_url text,
  ADD COLUMN IF NOT EXISTS captions_url text;

CREATE OR REPLACE FUNCTION public.guard_private_video_share_mp4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.visibility = 'private' THEN
    NEW.share_mp4_url := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_private_video_share_mp4() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_private_share_mp4 ON public.videos;
CREATE TRIGGER trg_guard_private_share_mp4
  BEFORE INSERT OR UPDATE OF visibility, share_mp4_url ON public.videos
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_private_video_share_mp4();
