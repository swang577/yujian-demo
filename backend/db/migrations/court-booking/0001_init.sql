CREATE SCHEMA IF NOT EXISTS mod_court_booking;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_court_booking_rls') THEN
    CREATE ROLE mod_court_booking_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_court_booking_rls TO CURRENT_USER;

CREATE TYPE mod_court_booking.booking_status AS ENUM ('draft', 'confirmed', 'cancelled', 'checked_in');

CREATE TABLE mod_court_booking.venue_pricing (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES core_tenancy.location (id),
  base_price_fen_per_hour integer NOT NULL,
  peak_multiplier numeric(8, 4) NOT NULL DEFAULT 1.5000,
  weekday_promo_multiplier numeric(8, 4) NOT NULL DEFAULT 0.8000,
  weekday_promo_start_local time NOT NULL DEFAULT '09:00',
  weekday_promo_end_local time NOT NULL DEFAULT '17:00',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT venue_pricing_base_chk CHECK (base_price_fen_per_hour > 0),
  CONSTRAINT venue_pricing_peak_chk CHECK (peak_multiplier > 0),
  CONSTRAINT venue_pricing_promo_chk CHECK (weekday_promo_multiplier > 0),
  CONSTRAINT venue_pricing_window_chk CHECK (weekday_promo_start_local < weekday_promo_end_local),
  UNIQUE (tenant_id, location_id)
);

CREATE TABLE mod_court_booking.court_booking (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES core_tenancy.location (id),
  buyer_user_id uuid NOT NULL,
  order_id uuid,
  status mod_court_booking.booking_status NOT NULL,
  slot_ids uuid[] NOT NULL,
  resource_id uuid NOT NULL,
  total_fen integer NOT NULL,
  pricing_snapshot jsonb NOT NULL,
  cancelled_at timestamptz,
  checked_in_at timestamptz,
  check_in_override boolean NOT NULL DEFAULT false,
  check_in_override_reason text,
  check_in_override_membership_id uuid,
  check_in_token_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT court_booking_total_chk CHECK (total_fen >= 0),
  CONSTRAINT court_booking_slots_chk CHECK (cardinality(slot_ids) > 0),
  CONSTRAINT court_booking_override_chk CHECK (
    check_in_override = false
    OR (check_in_override_reason IS NOT NULL AND char_length(check_in_override_reason) > 0)
  )
);

CREATE UNIQUE INDEX court_booking_order_id_idx ON mod_court_booking.court_booking (order_id);

CREATE INDEX court_booking_tenant_buyer_idx ON mod_court_booking.court_booking (tenant_id, buyer_user_id);

CREATE TABLE mod_court_booking.check_in_token (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES mod_court_booking.court_booking (id) ON DELETE CASCADE,
  version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  UNIQUE (booking_id, version)
);

ALTER TABLE mod_court_booking.venue_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_court_booking.court_booking ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_court_booking.check_in_token ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_court_booking.venue_pricing
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_court_booking.court_booking
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_court_booking.check_in_token
  USING (
    EXISTS (
      SELECT 1 FROM mod_court_booking.court_booking AS booking
      WHERE booking.id = check_in_token.booking_id
        AND booking.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM mod_court_booking.court_booking AS booking
      WHERE booking.id = check_in_token.booking_id
        AND booking.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  );

GRANT USAGE ON SCHEMA mod_court_booking TO mod_court_booking_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_court_booking TO mod_court_booking_rls;
GRANT USAGE ON SCHEMA kernel TO mod_court_booking_rls;
GRANT INSERT ON kernel.event_outbox TO mod_court_booking_rls;
GRANT INSERT ON kernel.audit_log TO mod_court_booking_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_court_booking_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_court_booking_rls;
GRANT SELECT, REFERENCES ON core_tenancy.location TO mod_court_booking_rls;
