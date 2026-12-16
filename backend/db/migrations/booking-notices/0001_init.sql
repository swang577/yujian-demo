CREATE SCHEMA IF NOT EXISTS mod_booking_notices;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_booking_notices_rls') THEN
    CREATE ROLE mod_booking_notices_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_booking_notices_rls TO CURRENT_USER;

-- One row per message that must not repeat (a reminder per start time, one notice per term purchase).
CREATE TABLE mod_booking_notices.sent_key (
  dedupe_key text NOT NULL,
  recipient_user_id uuid NOT NULL,
  kind text NOT NULL,
  starts_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dedupe_key, recipient_user_id, kind, starts_at)
);

CREATE TABLE mod_booking_notices.merchant_alert (
  seq bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  dedupe_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('new', 'changed', 'cancelled')),
  ref_type text NOT NULL,
  ref_id uuid NOT NULL,
  location_name text NOT NULL,
  item_name text NOT NULL,
  starts_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key, kind)
);

CREATE INDEX merchant_alert_tenant_seq_idx ON mod_booking_notices.merchant_alert (tenant_id, seq DESC);

CREATE TABLE mod_booking_notices.merchant_alert_read (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  last_read_seq bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

ALTER TABLE mod_booking_notices.merchant_alert ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_booking_notices.merchant_alert_read ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_booking_notices.merchant_alert
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_booking_notices.merchant_alert_read
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_booking_notices TO mod_booking_notices_rls;
GRANT SELECT, INSERT, UPDATE ON mod_booking_notices.merchant_alert, mod_booking_notices.merchant_alert_read TO mod_booking_notices_rls;
GRANT USAGE, SELECT ON SEQUENCE mod_booking_notices.merchant_alert_seq_seq TO mod_booking_notices_rls;
