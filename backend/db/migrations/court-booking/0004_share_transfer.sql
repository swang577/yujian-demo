-- Sharing a paid court booking and transferring it. payer_user_id is set only once a booking has changed hands.
ALTER TABLE mod_court_booking.court_booking
  ADD COLUMN share_party_size smallint,
  ADD COLUMN share_places smallint,
  ADD COLUMN share_fen integer,
  ADD COLUMN list_price_fen integer,
  ADD COLUMN payer_user_id uuid,
  ADD COLUMN transferred_at timestamptz;

-- One row per payment by somebody else towards a booking: a joiner's share or a buyer's transfer price.
-- status is that person's money; payout is the same amount owed back to whoever paid for the booking.
CREATE TABLE mod_court_booking.court_share (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  booking_id uuid NOT NULL REFERENCES mod_court_booking.court_booking (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('share', 'transfer')),
  user_id uuid NOT NULL,
  member_id uuid,
  amount_fen integer NOT NULL CHECK (amount_fen > 0),
  pay_method text NOT NULL CHECK (pay_method IN ('online', 'member_card')),
  order_id uuid,
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'left', 'withdrawn', 'lapsed', 'refund_due', 'refunded')),
  payout text NOT NULL DEFAULT 'none' CHECK (payout IN ('none', 'held', 'sending', 'returned', 'void')),
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  ended_at timestamptz,
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX court_share_booking_idx ON mod_court_booking.court_share (booking_id);
CREATE UNIQUE INDEX court_share_order_uq ON mod_court_booking.court_share (order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX court_share_place_uq ON mod_court_booking.court_share
  (booking_id, user_id, COALESCE(member_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status IN ('pending', 'paid', 'left');
CREATE INDEX court_share_owed_idx ON mod_court_booking.court_share (status, payout)
  WHERE status = 'refund_due' OR payout IN ('held', 'sending');

ALTER TABLE mod_court_booking.court_share ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mod_court_booking.court_share
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON mod_court_booking.court_share TO mod_court_booking_rls;
