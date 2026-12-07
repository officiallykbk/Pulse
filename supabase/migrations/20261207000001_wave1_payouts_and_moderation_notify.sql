/*
# Wave 1: Creator Payout Withdrawals & Moderation Inbox Notifications

## Summary
1. `public.creator_payout_requests` table with owner/admin read-only RLS (zero client writes),
   plus a partial unique index preventing concurrent active pending/processing requests per creator.
2. `public.get_creator_payout_summary()` RPC returning lifetime net earnings, pending/paid totals,
   available balance, active request flag, and minimum payout threshold (GHS 20 / 2000 pesewas).
3. `public.request_creator_payout(p_amount_pesewas integer)` SECURITY DEFINER RPC guarded by
   `pg_advisory_xact_lock` to prevent double-spend withdrawals, enforcing the GHS 20 minimum and
   snapshotting the creator's saved `creator_payout_profiles` MoMo details.
4. `public.process_creator_payout_request(...)` SECURITY DEFINER RPC for admins/moderators to move
   payouts to `processing`, `paid` (with MoMo reference), or `rejected` (with note, returning funds
   to available balance) and emit a creator inbox notification on settlement.
5. `trg_notify_on_moderation` AFTER UPDATE trigger on `public.videos` notifying creators in their
   Activity Inbox when a video is rejected or deactivated by a moderator.
*/

-- ============================================================================
-- 1. Creator Payout Requests Table & RLS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.creator_payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_pesewas integer NOT NULL CHECK (amount_pesewas > 0),
  momo_network text NOT NULL CHECK (momo_network IN ('MTN', 'VODAFONE', 'AIRTELTIGO')),
  momo_number text NOT NULL,
  account_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'paid', 'rejected')),
  admin_note text,
  paid_reference text,
  processed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_creator_payout_requests_creator_recent
  ON public.creator_payout_requests (creator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_creator_payout_requests_status_created
  ON public.creator_payout_requests (status, created_at ASC);

-- Prevent a creator from queuing multiple overlapping pending/processing requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_payout_requests_one_active
  ON public.creator_payout_requests (creator_id)
  WHERE status IN ('pending', 'processing');

ALTER TABLE public.creator_payout_requests ENABLE ROW LEVEL SECURITY;

-- Deliberately NO client INSERT/UPDATE/DELETE policies on creator_payout_requests:
-- all mutations must pass through request_creator_payout or process_creator_payout_request.
DROP POLICY IF EXISTS "read_own_or_admin_payout_requests" ON public.creator_payout_requests;
CREATE POLICY "read_own_or_admin_payout_requests"
ON public.creator_payout_requests FOR SELECT
TO authenticated
USING (
  creator_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('admin', 'moderator')
  )
);

-- ============================================================================
-- 2. Creator Payout Summary RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_creator_payout_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lifetime_net bigint := 0;
  v_usd_net bigint := 0;
  v_pending bigint := 0;
  v_paid bigint := 0;
  v_has_active boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    coalesce(sum(net_amount_pesewas) FILTER (WHERE upper(currency) = 'GHS'), 0)::bigint,
    coalesce(sum(net_amount_pesewas) FILTER (WHERE upper(currency) = 'USD'), 0)::bigint
  INTO v_lifetime_net, v_usd_net
  FROM public.creator_tips
  WHERE creator_id = v_uid;

  SELECT
    coalesce(sum(amount_pesewas) FILTER (WHERE status IN ('pending', 'processing')), 0)::bigint,
    coalesce(sum(amount_pesewas) FILTER (WHERE status = 'paid'), 0)::bigint,
    coalesce(bool_or(status IN ('pending', 'processing')), false)
  INTO v_pending, v_paid, v_has_active
  FROM public.creator_payout_requests
  WHERE creator_id = v_uid;

  RETURN jsonb_build_object(
    'lifetime_net_pesewas', v_lifetime_net,
    'usd_net_cents', v_usd_net,
    'pending_payout_pesewas', v_pending,
    'paid_payout_pesewas', v_paid,
    'available_balance_pesewas', greatest(0, v_lifetime_net - v_pending - v_paid),
    'has_active_request', v_has_active,
    'min_payout_pesewas', 2000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_creator_payout_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_creator_payout_summary() TO authenticated;

-- ============================================================================
-- 3. Atomic Creator Payout Request RPC (Anti-Double-Spend Lock)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.request_creator_payout(p_amount_pesewas integer)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_min_pesewas constant integer := 2000; -- GHS 20.00 minimum
  v_profile public.creator_payout_profiles%ROWTYPE;
  v_lifetime_net bigint := 0;
  v_committed bigint := 0;
  v_available bigint := 0;
  v_has_active boolean := false;
  v_created public.creator_payout_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_amount_pesewas IS NULL OR p_amount_pesewas < v_min_pesewas THEN
    RAISE EXCEPTION 'Minimum payout withdrawal is GHS 20.00';
  END IF;

  -- Serialize concurrent withdrawal attempts for the same creator within this transaction
  PERFORM pg_advisory_xact_lock(hashtext('creator_payout:' || v_uid::text));

  SELECT EXISTS (
    SELECT 1
    FROM public.creator_payout_requests
    WHERE creator_id = v_uid
      AND status IN ('pending', 'processing')
  ) INTO v_has_active;

  IF v_has_active THEN
    RAISE EXCEPTION 'You already have an active payout request in progress';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.creator_payout_profiles
  WHERE user_id = v_uid;

  IF NOT FOUND
     OR nullif(trim(v_profile.momo_number), '') IS NULL
     OR nullif(trim(v_profile.account_name), '') IS NULL THEN
    RAISE EXCEPTION 'Save your Mobile Money payout details before requesting a withdrawal';
  END IF;

  SELECT coalesce(sum(net_amount_pesewas), 0)::bigint
  INTO v_lifetime_net
  FROM public.creator_tips
  WHERE creator_id = v_uid
    AND upper(currency) = 'GHS';

  SELECT coalesce(sum(amount_pesewas), 0)::bigint
  INTO v_committed
  FROM public.creator_payout_requests
  WHERE creator_id = v_uid
    AND status IN ('pending', 'processing', 'paid');

  v_available := greatest(0, v_lifetime_net - v_committed);

  IF p_amount_pesewas > v_available THEN
    RAISE EXCEPTION 'Insufficient available balance for this payout request';
  END IF;

  INSERT INTO public.creator_payout_requests (
    creator_id,
    amount_pesewas,
    momo_network,
    momo_number,
    account_name,
    status
  )
  VALUES (
    v_uid,
    p_amount_pesewas,
    v_profile.momo_network,
    v_profile.momo_number,
    v_profile.account_name,
    'pending'
  )
  RETURNING * INTO v_created;

  RETURN jsonb_build_object(
    'request', to_jsonb(v_created),
    'available_balance_pesewas', greatest(0, v_available - p_amount_pesewas)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_creator_payout(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_creator_payout(integer) TO authenticated;

-- ============================================================================
-- 4. Admin Payout Settlement RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_creator_payout_request(
  p_request_id uuid,
  p_status text,
  p_paid_reference text DEFAULT NULL,
  p_admin_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_req public.creator_payout_requests%ROWTYPE;
  v_updated public.creator_payout_requests%ROWTYPE;
  v_clean_ref text := nullif(trim(coalesce(p_paid_reference, '')), '');
  v_clean_note text := nullif(trim(coalesce(p_admin_note, '')), '');
  v_amount_label text;
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_admin_id
      AND p.role IN ('admin', 'moderator')
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Administrator permissions required';
  END IF;

  IF p_status NOT IN ('processing', 'paid', 'rejected') THEN
    RAISE EXCEPTION 'Invalid payout status';
  END IF;

  SELECT *
  INTO v_req
  FROM public.creator_payout_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payout request not found';
  END IF;

  IF v_req.status IN ('paid', 'rejected') THEN
    RAISE EXCEPTION 'Payout request has already been finalized';
  END IF;

  IF p_status = 'paid' AND v_clean_ref IS NULL THEN
    RAISE EXCEPTION 'MoMo transaction reference is required to mark a payout as paid';
  END IF;

  IF p_status = 'rejected' AND v_clean_note IS NULL THEN
    RAISE EXCEPTION 'A note is required when rejecting a payout request';
  END IF;

  UPDATE public.creator_payout_requests
  SET
    status = p_status,
    paid_reference = coalesce(v_clean_ref, paid_reference),
    admin_note = coalesce(v_clean_note, admin_note),
    processed_by = v_admin_id,
    processed_at = CASE WHEN p_status IN ('paid', 'rejected') THEN now() ELSE processed_at END
  WHERE id = p_request_id
  RETURNING * INTO v_updated;

  v_amount_label := 'GHS ' || to_char(v_updated.amount_pesewas / 100.0, 'FM999990.00');

  IF p_status = 'paid' THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, preview_text)
    VALUES (
      v_updated.creator_id,
      NULL,
      'tip',
      left(
        'Payout of ' || v_amount_label || ' sent to ' || v_updated.momo_network || ' (' || v_updated.momo_number || '). Ref: ' || v_updated.paid_reference,
        160
      )
    );
  ELSIF p_status = 'rejected' THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, preview_text)
    VALUES (
      v_updated.creator_id,
      NULL,
      'moderation',
      left(
        'Payout request of ' || v_amount_label || ' was declined: ' || v_updated.admin_note || '. Funds returned to your available balance.',
        160
      )
    );
  END IF;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.process_creator_payout_request(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_creator_payout_request(uuid, text, text, text) TO authenticated;

-- ============================================================================
-- 5. Moderation Inbox Trigger on public.videos
-- ============================================================================
CREATE OR REPLACE FUNCTION public.notify_on_video_moderation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_became_rejected boolean := (NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected');
  v_deactivated_by_mod boolean := (
    OLD.is_active = true
    AND NEW.is_active = false
    AND NEW.status IS DISTINCT FROM 'failed'
    AND NEW.visibility IS NOT DISTINCT FROM OLD.visibility
    AND auth.uid() IS DISTINCT FROM NEW.uploader_id
  );
  v_reason text;
  v_title text;
BEGIN
  IF NEW.uploader_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_became_rejected OR v_deactivated_by_mod THEN
    v_title := coalesce(nullif(trim(NEW.title), ''), 'Your reel');
    v_reason := coalesce(nullif(trim(NEW.rejection_reason), ''), 'Community guidelines review');

    INSERT INTO public.notifications (recipient_id, actor_id, type, video_id, preview_text)
    VALUES (
      NEW.uploader_id,
      NULL,
      'moderation',
      NEW.id,
      left('"' || v_title || '" was taken down: ' || v_reason, 160)
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_video_moderation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_on_moderation ON public.videos;
CREATE TRIGGER trg_notify_on_moderation
  AFTER UPDATE ON public.videos
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_video_moderation();
