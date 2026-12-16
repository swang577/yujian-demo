CREATE SCHEMA IF NOT EXISTS mod_scheduling;

CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_scheduling_rls') THEN
    CREATE ROLE mod_scheduling_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_scheduling_rls TO CURRENT_USER;

CREATE TYPE mod_scheduling.resource_type AS ENUM ('court', 'piste', 'coach', 'room');

CREATE TYPE mod_scheduling.resource_status AS ENUM ('active', 'inactive');

CREATE TYPE mod_scheduling.slot_status AS ENUM ('free', 'held', 'booked', 'blocked');

CREATE TABLE mod_scheduling.resource (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES core_tenancy.location (id),
  type mod_scheduling.resource_type NOT NULL,
  name text NOT NULL,
  slot_minutes smallint NOT NULL DEFAULT 60,
  display_index integer NOT NULL DEFAULT 0,
  sport_id text,
  external_ref jsonb,
  status mod_scheduling.resource_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT resource_slot_minutes_chk CHECK (slot_minutes IN (30, 45, 60, 90)),
  CONSTRAINT resource_name_chk CHECK (char_length(name) > 0)
);

CREATE INDEX resource_tenant_location_type_idx ON mod_scheduling.resource (tenant_id, location_id, type);

CREATE TABLE mod_scheduling.availability_rule (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  resource_id uuid NOT NULL REFERENCES mod_scheduling.resource (id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL,
  start_local_time time NOT NULL,
  end_local_time time NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_rule_dow_chk CHECK (day_of_week BETWEEN 0 AND 6),
  CONSTRAINT availability_rule_time_chk CHECK (start_local_time < end_local_time),
  CONSTRAINT availability_rule_effective_chk CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX availability_rule_resource_dow_idx ON mod_scheduling.availability_rule (resource_id, day_of_week);

CREATE TABLE mod_scheduling.availability_exception (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  resource_id uuid NOT NULL REFERENCES mod_scheduling.resource (id) ON DELETE CASCADE,
  local_date date NOT NULL,
  closed boolean NOT NULL,
  start_local_time time,
  end_local_time time,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_exception_time_chk CHECK (
    (start_local_time IS NULL AND end_local_time IS NULL)
    OR (start_local_time IS NOT NULL AND end_local_time IS NOT NULL AND start_local_time < end_local_time)
  ),
  UNIQUE (resource_id, local_date)
);

CREATE TABLE mod_scheduling.slot (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  resource_id uuid NOT NULL REFERENCES mod_scheduling.resource (id) ON DELETE CASCADE,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  status mod_scheduling.slot_status NOT NULL,
  hold_order_id uuid,
  hold_expires_at timestamptz,
  booking_ref jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT slot_range_chk CHECK (end_at > start_at),
  CONSTRAINT slot_hold_fields_chk CHECK (
    (status = 'held' AND hold_order_id IS NOT NULL AND hold_expires_at IS NOT NULL)
    OR (status <> 'held' AND hold_order_id IS NULL AND hold_expires_at IS NULL)
  ),
  CONSTRAINT slot_booking_ref_chk CHECK (booking_ref IS NULL OR status = 'booked')
);

CREATE INDEX slot_tenant_resource_start_idx ON mod_scheduling.slot (tenant_id, resource_id, start_at);

CREATE UNIQUE INDEX slot_resource_start_idx ON mod_scheduling.slot (resource_id, start_at);

CREATE INDEX slot_held_expiry_idx ON mod_scheduling.slot (status, hold_expires_at) WHERE status = 'held';

ALTER TABLE mod_scheduling.slot
  ADD CONSTRAINT slot_no_overlap_held_booked
  EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  )
  WHERE (status IN ('held', 'booked'));

CREATE TABLE mod_scheduling.slot_generation_cursor (
  tenant_id uuid PRIMARY KEY,
  last_run_at timestamptz NOT NULL,
  horizon_date date NOT NULL
);

ALTER TABLE mod_scheduling.resource ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.availability_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.availability_exception ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.slot ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_scheduling.slot_generation_cursor ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_scheduling.resource
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.availability_rule
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.availability_exception
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.slot
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_scheduling.slot_generation_cursor
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_scheduling TO mod_scheduling_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_scheduling TO mod_scheduling_rls;
GRANT USAGE ON SCHEMA kernel TO mod_scheduling_rls;
GRANT INSERT ON kernel.event_outbox TO mod_scheduling_rls;
GRANT INSERT ON kernel.audit_log TO mod_scheduling_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_scheduling_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_scheduling_rls;
GRANT SELECT, REFERENCES ON core_tenancy.location TO mod_scheduling_rls;
