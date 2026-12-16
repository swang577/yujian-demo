CREATE SCHEMA IF NOT EXISTS mod_stringing;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_stringing_rls') THEN
    CREATE ROLE mod_stringing_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_stringing_rls TO CURRENT_USER;

CREATE TABLE mod_stringing.venue (
  location_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  -- Platform oversight: a suspended venue takes no new orders, whatever it has switched on itself.
  suspended boolean NOT NULL DEFAULT false,
  suspend_reason text,
  labour_fee_fen integer NOT NULL CHECK (labour_fee_fen >= 0),
  turnaround_hours integer NOT NULL CHECK (turnaround_hours BETWEEN 1 AND 720),
  drop_off_days integer NOT NULL DEFAULT 7 CHECK (drop_off_days BETWEEN 1 AND 90),
  collect_days integer NOT NULL DEFAULT 30 CHECK (collect_days BETWEEN 1 AND 365),
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mod_stringing.string_option (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES mod_stringing.venue (location_id),
  brand text NOT NULL,
  name text NOT NULL,
  price_fen integer NOT NULL CHECK (price_fen >= 0),
  tension_min_lbs numeric(4,1) NOT NULL,
  tension_max_lbs numeric(4,1) NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT string_tension_chk CHECK (tension_min_lbs > 0 AND tension_max_lbs >= tension_min_lbs)
);
CREATE INDEX string_option_location_idx ON mod_stringing.string_option (location_id, brand, name);

CREATE TABLE mod_stringing.job (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES mod_stringing.venue (location_id),
  buyer_user_id uuid NOT NULL,
  member_id uuid,
  racket_description text NOT NULL,
  string_option_id uuid NOT NULL REFERENCES mod_stringing.string_option (id),
  -- Name and prices are snapshots: a later price list change never touches an order.
  string_name text NOT NULL,
  tension_lbs numeric(4,1) NOT NULL,
  note text,
  string_fee_fen integer NOT NULL,
  labour_fee_fen integer NOT NULL,
  total_fen integer NOT NULL CHECK (total_fen > 0),
  pay_method text NOT NULL CHECK (pay_method IN ('online', 'member_card')),
  order_id uuid,
  status text NOT NULL CHECK (status IN ('awaiting_payment', 'paid', 'received', 'stringing', 'ready', 'collected', 'abandoned', 'cancelling', 'cancelled')),
  -- Money given back or promised back. Reserved before it is sent, so it can never pass the total.
  refunded_fen integer NOT NULL DEFAULT 0,
  cancel_refund_fen integer NOT NULL DEFAULT 0,
  cancel_reason text,
  pickup_code text,
  redo_count integer NOT NULL DEFAULT 0,
  turnaround_hours integer NOT NULL,
  drop_off_days integer NOT NULL,
  collect_days integer NOT NULL,
  drop_off_by timestamptz,
  due_at timestamptz,
  collect_by timestamptz,
  drop_off_reminded_at timestamptz,
  collection_reminded_at timestamptz,
  paid_at timestamptz,
  received_at timestamptz,
  work_started_at timestamptz,
  ready_at timestamptz,
  collected_at timestamptz,
  cancelled_at timestamptz,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_total_chk CHECK (total_fen = string_fee_fen + labour_fee_fen),
  CONSTRAINT job_refund_chk CHECK (refunded_fen BETWEEN 0 AND total_fen),
  CONSTRAINT job_idempotency_uq UNIQUE (buyer_user_id, idempotency_key)
);
CREATE INDEX job_queue_idx ON mod_stringing.job (tenant_id, status, created_at, id);
CREATE INDEX job_buyer_idx ON mod_stringing.job (buyer_user_id, created_at DESC, id);
CREATE INDEX job_order_idx ON mod_stringing.job (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX job_sweep_idx ON mod_stringing.job (status) WHERE status IN ('awaiting_payment', 'paid', 'ready');

CREATE TABLE mod_stringing.complaint (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  job_id uuid NOT NULL REFERENCES mod_stringing.job (id),
  resolution text NOT NULL CHECK (resolution IN ('redo', 'refund', 'rejected')),
  reason text NOT NULL,
  refund_fen integer NOT NULL DEFAULT 0 CHECK (refund_fen >= 0),
  refund_status text NOT NULL CHECK (refund_status IN ('none', 'pending', 'done', 'failed')),
  created_by_user_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  -- Keys of later requests that resumed this refund while it was unsent.
  retry_keys uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complaint_idempotency_uq UNIQUE (job_id, idempotency_key)
);

ALTER TABLE mod_stringing.venue ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_stringing.string_option ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_stringing.job ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_stringing.complaint ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_stringing.venue
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY tenant_isolation ON mod_stringing.string_option
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY tenant_isolation ON mod_stringing.job
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY tenant_isolation ON mod_stringing.complaint
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_stringing TO mod_stringing_rls;
GRANT SELECT, INSERT, UPDATE ON mod_stringing.venue, mod_stringing.string_option, mod_stringing.job, mod_stringing.complaint
  TO mod_stringing_rls;
GRANT USAGE ON SCHEMA kernel TO mod_stringing_rls;
GRANT INSERT ON kernel.event_outbox TO mod_stringing_rls;
GRANT INSERT ON kernel.audit_log TO mod_stringing_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_stringing_rls;
