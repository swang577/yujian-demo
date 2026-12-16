ALTER TABLE mod_court_booking.court_booking
  ADD COLUMN pay_method text NOT NULL DEFAULT 'online',
  ADD COLUMN channel text NOT NULL DEFAULT 'desk',
  ADD COLUMN cancel_cutoff_hours smallint NOT NULL DEFAULT 24,
  ADD COLUMN start_at timestamptz,
  ADD COLUMN end_at timestamptz,
  ADD COLUMN refund_authorized boolean NOT NULL DEFAULT false,
  ADD COLUMN forfeited_at timestamptz,
  ADD COLUMN waived_at timestamptz,
  ADD COLUMN waived_by_membership_id uuid,
  ADD COLUMN waive_reason text,
  ADD COLUMN idempotency_key text,
  ADD COLUMN request_hash text,
  ADD CONSTRAINT court_booking_pay_method_chk CHECK (pay_method IN ('online', 'package', 'member_card')),
  ADD CONSTRAINT court_booking_channel_chk CHECK (channel IN ('app', 'desk'));

CREATE UNIQUE INDEX court_booking_idempotency_uq ON mod_court_booking.court_booking (buyer_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Existing bookings: app unless the front desk opened the order.
UPDATE mod_court_booking.court_booking AS booking
SET channel = 'app'
FROM core_commerce."order" AS buyer_order
WHERE buyer_order.id = booking.order_id AND buyer_order.metadata->>'source' IS DISTINCT FROM 'front_desk';

-- Drafts with no order yet are app holds in flight.
UPDATE mod_court_booking.court_booking
SET channel = 'app'
WHERE status = 'draft' AND order_id IS NULL AND buyer_user_id IS NOT NULL;

UPDATE mod_court_booking.court_booking AS booking
SET start_at = times.start_at, end_at = times.end_at
FROM (
  SELECT b.id, min(s.start_at) AS start_at, max(s.end_at) AS end_at
  FROM mod_court_booking.court_booking AS b JOIN mod_scheduling.slot AS s ON s.id = ANY(b.slot_ids)
  GROUP BY b.id
) AS times
WHERE times.id = booking.id;

UPDATE mod_court_booking.court_booking
SET refund_authorized = true
WHERE pricing_snapshot->>'refundAuthorized' = 'true';

UPDATE mod_court_booking.court_booking
SET start_at = (pricing_snapshot->'lines'->0->>'startAt')::timestamptz,
    end_at = (pricing_snapshot->'lines'->-1->>'endAt')::timestamptz
WHERE start_at IS NULL AND jsonb_array_length(pricing_snapshot->'lines') > 0;
