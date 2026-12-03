/*
# Trust & Safety reporting foundation

Extends the existing reports table without deleting legacy columns, adds typed
targets and stable references, aggregates reports into safety cases, and grants
moderators the minimum report/case access needed by the admin console.
*/

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS comment_id uuid REFERENCES comments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS public_reference text,
  ADD COLUMN IF NOT EXISTS target_type text,
  ADD COLUMN IF NOT EXISTS target_id text,
  ADD COLUMN IF NOT EXISTS category_code text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS safety_flags jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS playback_start_seconds numeric,
  ADD COLUMN IF NOT EXISTS playback_end_seconds numeric,
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS priority text,
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS case_id uuid;

UPDATE reports
SET
  target_type = COALESCE(
    target_type,
    CASE
      WHEN comment_id IS NOT NULL THEN 'comment'
      WHEN video_id IS NOT NULL THEN 'video'
      WHEN reported_user_id IS NOT NULL THEN 'profile'
      ELSE NULL
    END
  ),
  target_id = COALESCE(target_id, comment_id::text, video_id::text, reported_user_id::text),
  category_code = COALESCE(
    category_code,
    CASE lower(reason)
      WHEN 'harassment' THEN 'harassment_threats'
      WHEN 'comment_harassment' THEN 'harassment_threats'
      WHEN 'hate' THEN 'hate_abuse'
      WHEN 'comment_hate' THEN 'hate_abuse'
      WHEN 'spam' THEN 'spam_misleading'
      WHEN 'comment_spam' THEN 'spam_misleading'
      WHEN 'copyright' THEN 'copyright'
      ELSE 'other'
    END
  ),
  source = COALESCE(
    source,
    CASE
      WHEN comment_id IS NOT NULL THEN 'comment_menu'
      WHEN video_id IS NOT NULL THEN 'video_options'
      WHEN reported_user_id IS NOT NULL THEN 'profile_menu'
      ELSE 'support'
    END
  ),
  public_reference = COALESCE(
    public_reference,
    'PS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  ),
  request_id = COALESCE(request_id, gen_random_uuid()::text),
  priority = COALESCE(
    priority,
    CASE
      WHEN lower(reason) IN ('child_safety', 'non_consensual_content', 'privacy_doxxing', 'self_harm') THEN 'P1'
      WHEN lower(reason) IN ('harassment', 'comment_harassment', 'hate', 'comment_hate', 'graphic_violence', 'impersonation_scam') THEN 'P2'
      ELSE 'P3'
    END
  ),
  policy_version = COALESCE(policy_version, 'legacy');

CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_public_reference
  ON reports(public_reference)
  WHERE public_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_request_id
  ON reports(request_id)
  WHERE request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reports_target
  ON reports(target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reports_priority_status
  ON reports(priority, status, created_at ASC);

CREATE TABLE IF NOT EXISTS safety_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregation_key text UNIQUE,
  target_type text NOT NULL,
  target_id text NOT NULL,
  priority text NOT NULL DEFAULT 'P3',
  status text NOT NULL DEFAULT 'open',
  report_count integer NOT NULL DEFAULT 1,
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decision_code text,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT safety_cases_target_type_check
    CHECK (target_type IN ('video', 'comment', 'profile', 'ad')),
  CONSTRAINT safety_cases_priority_check
    CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
  CONSTRAINT safety_cases_status_check
    CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed'))
);

ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_case_id_fkey;

ALTER TABLE reports
  ADD CONSTRAINT reports_case_id_fkey
  FOREIGN KEY (case_id) REFERENCES safety_cases(id) ON DELETE SET NULL;

ALTER TABLE safety_cases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "moderators_select_reports" ON reports;
CREATE POLICY "moderators_select_reports"
ON reports FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
);

DROP POLICY IF EXISTS "moderators_update_reports" ON reports;
CREATE POLICY "moderators_update_reports"
ON reports FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
);

DROP POLICY IF EXISTS "moderators_select_safety_cases" ON safety_cases;
CREATE POLICY "moderators_select_safety_cases"
ON safety_cases FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
);

DROP POLICY IF EXISTS "moderators_update_safety_cases" ON safety_cases;
CREATE POLICY "moderators_update_safety_cases"
ON safety_cases FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'moderator')
  )
);

INSERT INTO safety_cases (
  aggregation_key,
  target_type,
  target_id,
  priority,
  report_count,
  created_at,
  updated_at
)
SELECT
  target_type || ':' || target_id,
  target_type,
  target_id,
  min(priority),
  count(*)::integer,
  min(created_at),
  max(created_at)
FROM reports
WHERE target_type IS NOT NULL AND target_id IS NOT NULL
GROUP BY target_type, target_id
ON CONFLICT (aggregation_key) DO NOTHING;

UPDATE reports
SET case_id = safety_cases.id
FROM safety_cases
WHERE reports.case_id IS NULL
  AND safety_cases.aggregation_key = reports.target_type || ':' || reports.target_id;

CREATE OR REPLACE FUNCTION attach_report_to_safety_case()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_case_id uuid;
  selected_key text;
BEGIN
  NEW.target_type := COALESCE(
    NEW.target_type,
    CASE
      WHEN NEW.comment_id IS NOT NULL THEN 'comment'
      WHEN NEW.video_id IS NOT NULL THEN 'video'
      WHEN NEW.reported_user_id IS NOT NULL THEN 'profile'
      ELSE NULL
    END
  );
  NEW.target_id := COALESCE(NEW.target_id, NEW.comment_id::text, NEW.video_id::text, NEW.reported_user_id::text);
  NEW.category_code := COALESCE(NEW.category_code, NEW.reason, 'other');
  NEW.public_reference := COALESCE(
    NEW.public_reference,
    'PS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  );
  NEW.request_id := COALESCE(NEW.request_id, gen_random_uuid()::text);
  NEW.priority := COALESCE(NEW.priority, 'P3');
  NEW.policy_version := COALESCE(NEW.policy_version, 'legacy');

  IF NEW.target_type IS NULL OR NEW.target_id IS NULL THEN
    RETURN NEW;
  END IF;

  selected_key := NEW.target_type || ':' || NEW.target_id;
  INSERT INTO safety_cases (
    aggregation_key,
    target_type,
    target_id,
    priority,
    report_count,
    created_at,
    updated_at
  )
  VALUES (
    selected_key,
    NEW.target_type,
    NEW.target_id,
    NEW.priority,
    1,
    NEW.created_at,
    NEW.created_at
  )
  ON CONFLICT (aggregation_key) DO UPDATE
  SET
    report_count = safety_cases.report_count + 1,
    priority = least(safety_cases.priority, EXCLUDED.priority),
    status = CASE
      WHEN safety_cases.status IN ('resolved', 'dismissed') THEN 'open'
      ELSE safety_cases.status
    END,
    resolved_at = CASE
      WHEN safety_cases.status IN ('resolved', 'dismissed') THEN NULL
      ELSE safety_cases.resolved_at
    END,
    updated_at = greatest(safety_cases.updated_at, EXCLUDED.updated_at)
  RETURNING id INTO selected_case_id;

  NEW.case_id := selected_case_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reports_attach_safety_case ON reports;
CREATE TRIGGER reports_attach_safety_case
BEFORE INSERT ON reports
FOR EACH ROW
EXECUTE FUNCTION attach_report_to_safety_case();

REVOKE ALL ON FUNCTION attach_report_to_safety_case() FROM PUBLIC;
REVOKE ALL ON FUNCTION attach_report_to_safety_case() FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_safety_cases_queue
  ON safety_cases(priority, status, created_at ASC);
