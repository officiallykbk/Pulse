-- Add parent_id to comments for nested reply threading, and allow public channel profile discovery for all viewers.

ALTER TABLE public.comments
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES public.comments(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_comments_parent_id
  ON public.comments (parent_id);

DROP POLICY IF EXISTS "public_read_profiles" ON public.profiles;
CREATE POLICY "public_read_profiles"
  ON public.profiles
  FOR SELECT
  TO anon, authenticated
  USING (true);
