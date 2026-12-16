ALTER TABLE mod_coaching.lesson_booking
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
  ADD CONSTRAINT lesson_booking_pay_method_chk CHECK (pay_method IN ('online', 'package', 'member_card')),
  ADD CONSTRAINT lesson_booking_channel_chk CHECK (channel IN ('app', 'desk'));

CREATE UNIQUE INDEX lesson_booking_idempotency_uq ON mod_coaching.lesson_booking (buyer_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Existing bookings: app unless the front desk opened the order.
UPDATE mod_coaching.lesson_booking AS booking
SET channel = 'app'
FROM core_commerce."order" AS buyer_order
WHERE buyer_order.id = booking.order_id AND buyer_order.metadata->>'source' IS DISTINCT FROM 'front_desk';

UPDATE mod_coaching.lesson_booking AS booking
SET start_at = times.start_at, end_at = times.end_at
FROM (
  SELECT b.id, min(s.start_at) AS start_at, max(s.end_at) AS end_at
  FROM mod_coaching.lesson_booking AS b JOIN mod_scheduling.slot AS s ON s.id = ANY(b.slot_ids)
  GROUP BY b.id
) AS times
WHERE times.id = booking.id;

ALTER TABLE mod_coaching.lesson_booking
  ALTER COLUMN order_id DROP NOT NULL,
  ADD COLUMN location_id uuid,
  ADD COLUMN total_fen integer NOT NULL DEFAULT 0;

UPDATE mod_coaching.lesson_booking AS booking
SET location_id = resource.location_id
FROM mod_coaching.coach_profile AS coach
JOIN mod_scheduling.resource AS resource ON resource.id = coach.resource_id
WHERE coach.id = booking.coach_profile_id;

UPDATE mod_coaching.lesson_booking AS booking
SET total_fen = hold.price_fen
FROM mod_coaching.lesson_hold AS hold
WHERE hold.lesson_booking_id = booking.id;

ALTER TABLE mod_coaching.lesson_hold
  ADD COLUMN channel text NOT NULL DEFAULT 'desk',
  ADD COLUMN cancel_cutoff_hours smallint NOT NULL DEFAULT 24,
  ADD COLUMN location_id uuid;

-- Holds still in flight at upgrade: an app hold must not turn into a desk booking (no forfeit, a second package debit).
UPDATE mod_coaching.lesson_hold AS hold
SET location_id = resource.location_id
FROM mod_scheduling.resource AS resource
WHERE resource.id = hold.resource_id;

UPDATE mod_coaching.lesson_hold AS hold
SET channel = 'app'
WHERE hold.buyer_user_id IS NOT NULL AND hold.status IN ('open', 'attached')
  AND NOT EXISTS (
    SELECT 1 FROM core_commerce."order" AS o WHERE o.id = hold.order_id AND o.metadata->>'source' = 'front_desk'
  );

ALTER TABLE mod_coaching.coach_profile
  ADD COLUMN weapons text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT coach_profile_weapons_chk CHECK (weapons <@ ARRAY['foil', 'epee', 'sabre']::text[]);

