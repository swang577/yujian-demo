CREATE TABLE mod_scheduling.booking_rule (
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES core_tenancy.location (id),
  advance_days smallint NOT NULL DEFAULT 14,
  cancel_cutoff_hours smallint NOT NULL DEFAULT 24,
  max_bookings_per_day smallint,
  no_show_threshold smallint DEFAULT 2,
  suspension_days smallint NOT NULL DEFAULT 7,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, location_id),
  CONSTRAINT booking_rule_advance_chk CHECK (advance_days BETWEEN 1 AND 14),
  CONSTRAINT booking_rule_cutoff_chk CHECK (cancel_cutoff_hours BETWEEN 0 AND 168),
  CONSTRAINT booking_rule_daily_chk CHECK (max_bookings_per_day IS NULL OR max_bookings_per_day BETWEEN 1 AND 20),
  CONSTRAINT booking_rule_threshold_chk CHECK (no_show_threshold IS NULL OR no_show_threshold BETWEEN 1 AND 10),
  CONSTRAINT booking_rule_suspension_chk CHECK (suspension_days BETWEEN 1 AND 90)
);

CREATE TABLE mod_scheduling.booking_suspension (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  lifted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX booking_suspension_user_idx ON mod_scheduling.booking_suspension (tenant_id, user_id, ends_at);

CREATE TABLE mod_scheduling.no_show (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL,
  user_id uuid NOT NULL,
  ref_type text NOT NULL,
  ref_id uuid NOT NULL,
  ended_at timestamptz NOT NULL,
  suspension_id uuid REFERENCES mod_scheduling.booking_suspension (id),
  waived_at timestamptz,
  waived_by_membership_id uuid,
  waive_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT no_show_ref_uq UNIQUE (ref_type, ref_id)
);

CREATE INDEX no_show_user_idx ON mod_scheduling.no_show (tenant_id, user_id);

-- Bookings made before this release are never turned into no-shows.
CREATE TABLE mod_scheduling.no_show_epoch (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  started_at timestamptz NOT NULL
);

INSERT INTO mod_scheduling.no_show_epoch (started_at) VALUES (now());

ALTER TABLE mod_scheduling.booking_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.booking_suspension ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.no_show ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_scheduling.booking_rule
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.booking_suspension
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.no_show
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON mod_scheduling.booking_rule, mod_scheduling.booking_suspension, mod_scheduling.no_show
  TO mod_scheduling_rls;
