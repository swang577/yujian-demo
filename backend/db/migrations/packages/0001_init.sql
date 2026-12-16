CREATE SCHEMA IF NOT EXISTS mod_packages;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_packages_rls') THEN
    CREATE ROLE mod_packages_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_packages_rls TO CURRENT_USER;

CREATE TYPE mod_packages.product_status AS ENUM ('active', 'archived');

CREATE TYPE mod_packages.package_status AS ENUM ('active', 'expired', 'depleted');

CREATE TYPE mod_packages.ledger_entry_type AS ENUM ('credit', 'debit', 'adjustment', 'expiry');

CREATE TYPE mod_packages.quote_status AS ENUM ('open', 'attached', 'consumed', 'released');

CREATE TABLE mod_packages.package_product (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  session_count integer NOT NULL,
  price_fen integer NOT NULL,
  validity_days integer NOT NULL,
  applicable_template_ids uuid[],
  applicable_lesson_types text[],
  sport_id text NOT NULL,
  status mod_packages.product_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_product_name_chk CHECK (char_length(name) > 0),
  CONSTRAINT package_product_sessions_chk CHECK (session_count > 0),
  CONSTRAINT package_product_price_chk CHECK (price_fen >= 0),
  CONSTRAINT package_product_validity_chk CHECK (validity_days > 0),
  CONSTRAINT package_product_lessons_chk CHECK (
    applicable_lesson_types IS NULL
    OR (
      cardinality(applicable_lesson_types) > 0
      AND applicable_lesson_types <@ ARRAY['private']::text[]
    )
  )
);

CREATE INDEX package_product_tenant_idx ON mod_packages.package_product (tenant_id);

CREATE TABLE mod_packages.member_package (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES mod_packages.package_product (id),
  buyer_user_id uuid NOT NULL,
  order_id uuid NOT NULL,
  session_balance integer NOT NULL,
  expires_at timestamptz NOT NULL,
  status mod_packages.package_status NOT NULL,
  previous_member_package_id uuid REFERENCES mod_packages.member_package (id),
  low_balance_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_package_balance_chk CHECK (session_balance >= 0),
  CONSTRAINT member_package_previous_chk CHECK (previous_member_package_id IS NULL OR previous_member_package_id <> id),
  CONSTRAINT member_package_status_chk CHECK (
    (status = 'active' AND session_balance > 0)
    OR (status = 'depleted' AND session_balance = 0)
    OR (status = 'expired' AND session_balance = 0)
  )
);

CREATE INDEX member_package_member_status_idx ON mod_packages.member_package (member_id, status);

CREATE INDEX member_package_expiry_idx ON mod_packages.member_package (tenant_id, expires_at) WHERE status = 'active';

CREATE TABLE mod_packages.package_ledger (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  member_package_id uuid NOT NULL REFERENCES mod_packages.member_package (id),
  entry_type mod_packages.ledger_entry_type NOT NULL,
  session_delta integer NOT NULL,
  ref_check_in_type text,
  ref_check_in_id uuid,
  ref_order_id uuid,
  reason_code text,
  reason_text text,
  actor_membership_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_ledger_check_in_type_chk CHECK (
    ref_check_in_type IS NULL OR ref_check_in_type IN ('class_attendance', 'lesson_booking')
  ),
  CONSTRAINT package_ledger_shape_chk CHECK (
    (
      entry_type = 'debit'
      AND session_delta = -1
      AND ref_check_in_type IS NOT NULL
      AND ref_check_in_id IS NOT NULL
    )
    OR (
      entry_type = 'credit'
      AND session_delta > 0
      AND ref_order_id IS NOT NULL
      AND ref_check_in_id IS NULL
    )
    OR (
      entry_type = 'adjustment'
      AND session_delta <> 0
      AND reason_code IS NOT NULL
      AND char_length(reason_code) > 0
      AND reason_text IS NOT NULL
      AND char_length(reason_text) > 0
      AND actor_membership_id IS NOT NULL
      AND ref_check_in_id IS NULL
    )
    OR (
      entry_type = 'expiry'
      AND session_delta < 0
      AND ref_check_in_id IS NULL
    )
  )
);

CREATE INDEX package_ledger_package_idx ON mod_packages.package_ledger (member_package_id, created_at);

CREATE UNIQUE INDEX package_ledger_debit_check_in_uq
  ON mod_packages.package_ledger (ref_check_in_type, ref_check_in_id)
  WHERE entry_type = 'debit';

-- Quote id is the future member_package id and the checkout refId. Price is never stored from the client.
CREATE TABLE mod_packages.package_quote (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES mod_packages.package_product (id),
  member_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL,
  previous_member_package_id uuid REFERENCES mod_packages.member_package (id),
  session_count integer NOT NULL,
  validity_days integer NOT NULL,
  price_fen integer NOT NULL,
  status mod_packages.quote_status NOT NULL,
  order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_quote_sessions_chk CHECK (session_count > 0),
  CONSTRAINT package_quote_validity_chk CHECK (validity_days > 0),
  CONSTRAINT package_quote_price_chk CHECK (price_fen >= 0)
);

CREATE INDEX package_quote_tenant_idx ON mod_packages.package_quote (tenant_id, status);

ALTER TABLE mod_packages.package_product ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_packages.member_package ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_packages.package_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_packages.package_quote ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_packages.package_product
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_packages.member_package
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_packages.package_ledger
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_packages.package_quote
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_packages TO mod_packages_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_packages TO mod_packages_rls;
GRANT USAGE ON SCHEMA kernel TO mod_packages_rls;
GRANT INSERT ON kernel.event_outbox TO mod_packages_rls;
GRANT INSERT ON kernel.audit_log TO mod_packages_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_packages_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_packages_rls;
GRANT SELECT ON core_tenancy.merchant TO mod_packages_rls;
GRANT SELECT ON core_tenancy.staff_membership TO mod_packages_rls;
GRANT USAGE ON SCHEMA core_sports TO mod_packages_rls;
GRANT SELECT ON core_sports.sports TO mod_packages_rls;
GRANT USAGE ON SCHEMA core_profiles TO mod_packages_rls;
GRANT SELECT ON core_profiles.members TO mod_packages_rls;
GRANT SELECT ON core_profiles.households TO mod_packages_rls;
GRANT USAGE ON SCHEMA core_consent TO mod_packages_rls;
GRANT SELECT ON core_consent.guardian_child_consents TO mod_packages_rls;
GRANT USAGE ON SCHEMA mod_classes TO mod_packages_rls;
GRANT SELECT ON mod_classes.class_template TO mod_packages_rls;
GRANT SELECT ON mod_classes.class_session TO mod_packages_rls;
GRANT USAGE ON SCHEMA mod_coaching TO mod_packages_rls;
GRANT SELECT ON mod_coaching.lesson_booking TO mod_packages_rls;
