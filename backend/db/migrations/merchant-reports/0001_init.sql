CREATE SCHEMA IF NOT EXISTS mod_merchant_reports;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_merchant_reports_rls') THEN
    CREATE ROLE mod_merchant_reports_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_merchant_reports_rls TO CURRENT_USER;

CREATE TABLE mod_merchant_reports.daily_revenue_rollup (
  tenant_id uuid NOT NULL,
  business_date date NOT NULL,
  source text NOT NULL,
  gross_fen integer NOT NULL,
  refund_fen integer NOT NULL,
  net_fen integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_revenue_rollup_pk PRIMARY KEY (tenant_id, business_date, source),
  CONSTRAINT daily_revenue_rollup_source_chk CHECK (source IN ('platform', 'front_desk')),
  CONSTRAINT daily_revenue_rollup_amounts_chk CHECK (gross_fen >= 0 AND refund_fen >= 0 AND net_fen = gross_fen - refund_fen)
);

CREATE TABLE mod_merchant_reports.revenue_detail_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  refund_id uuid,
  entry_kind text NOT NULL,
  business_date date NOT NULL,
  source text NOT NULL,
  gross_fen integer NOT NULL,
  refund_fen integer NOT NULL,
  original_paid_at timestamptz,
  refund_at timestamptz,
  buyer_user_id_last4 text,
  CONSTRAINT revenue_detail_kind_chk CHECK (entry_kind IN ('payment', 'refund')),
  CONSTRAINT revenue_detail_source_chk CHECK (source IN ('platform', 'front_desk')),
  CONSTRAINT revenue_detail_amounts_chk CHECK (gross_fen >= 0 AND refund_fen >= 0),
  CONSTRAINT revenue_detail_shape_chk CHECK (
    (entry_kind = 'payment' AND refund_id IS NULL AND refund_fen = 0 AND gross_fen > 0 AND refund_at IS NULL)
    OR (entry_kind = 'refund' AND refund_id IS NOT NULL AND gross_fen = 0 AND refund_fen > 0 AND refund_at IS NOT NULL)
  ),
  CONSTRAINT revenue_detail_buyer_chk CHECK (buyer_user_id_last4 IS NULL OR char_length(buyer_user_id_last4) = 4),
  CONSTRAINT revenue_detail_line_uq UNIQUE NULLS NOT DISTINCT (order_id, entry_kind, refund_id)
);

CREATE INDEX revenue_detail_tenant_date_idx ON mod_merchant_reports.revenue_detail_line (tenant_id, business_date, source);

CREATE TABLE mod_merchant_reports.hourly_utilization_rollup (
  tenant_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  business_date date NOT NULL,
  hour_local smallint NOT NULL,
  available_minutes integer NOT NULL,
  booked_minutes integer NOT NULL,
  CONSTRAINT hourly_utilization_rollup_pk PRIMARY KEY (tenant_id, resource_id, business_date, hour_local),
  CONSTRAINT hourly_utilization_hour_chk CHECK (hour_local BETWEEN 0 AND 23),
  CONSTRAINT hourly_utilization_minutes_chk CHECK (available_minutes >= 0 AND booked_minutes >= 0 AND booked_minutes <= available_minutes)
);

CREATE TABLE mod_merchant_reports.attendance_daily_rollup (
  tenant_id uuid NOT NULL,
  business_date date NOT NULL,
  sessions_count integer NOT NULL,
  checkins_count integer NOT NULL,
  missed_count integer NOT NULL,
  CONSTRAINT attendance_daily_rollup_pk PRIMARY KEY (tenant_id, business_date),
  CONSTRAINT attendance_daily_counts_chk CHECK (sessions_count >= 0 AND checkins_count >= 0 AND missed_count >= 0)
);

CREATE TABLE mod_merchant_reports.package_liability_snapshot (
  tenant_id uuid NOT NULL,
  as_of_date date NOT NULL,
  member_packages_active integer NOT NULL,
  sessions_outstanding integer NOT NULL,
  display_value_fen integer NOT NULL,
  CONSTRAINT package_liability_snapshot_pk PRIMARY KEY (tenant_id, as_of_date),
  CONSTRAINT package_liability_snapshot_chk CHECK (
    member_packages_active >= 0 AND sessions_outstanding >= 0 AND display_value_fen >= 0
  )
);

ALTER TABLE mod_merchant_reports.daily_revenue_rollup ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_merchant_reports.revenue_detail_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_merchant_reports.hourly_utilization_rollup ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_merchant_reports.attendance_daily_rollup ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_merchant_reports.package_liability_snapshot ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_merchant_reports.daily_revenue_rollup
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_merchant_reports.revenue_detail_line
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_merchant_reports.hourly_utilization_rollup
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_merchant_reports.attendance_daily_rollup
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_merchant_reports.package_liability_snapshot
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_merchant_reports TO mod_merchant_reports_rls;
GRANT SELECT ON mod_merchant_reports.daily_revenue_rollup TO mod_merchant_reports_rls;
GRANT SELECT ON mod_merchant_reports.revenue_detail_line TO mod_merchant_reports_rls;
GRANT SELECT, INSERT, UPDATE ON mod_merchant_reports.hourly_utilization_rollup TO mod_merchant_reports_rls;
GRANT SELECT, INSERT, UPDATE ON mod_merchant_reports.attendance_daily_rollup TO mod_merchant_reports_rls;
GRANT SELECT, INSERT, UPDATE ON mod_merchant_reports.package_liability_snapshot TO mod_merchant_reports_rls;

CREATE OR REPLACE FUNCTION mod_merchant_reports.refresh_views()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, mod_merchant_reports
AS $func$
BEGIN
  IF to_regclass('mod_scheduling.slot') IS NOT NULL AND to_regclass('mod_scheduling.resource') IS NOT NULL THEN
    EXECUTE $view$
      CREATE OR REPLACE VIEW mod_merchant_reports.v_slot_utilization
      WITH (security_barrier = true) AS
      SELECT
        slot.tenant_id,
        slot.resource_id,
        resource.location_id,
        slot.start_at,
        slot.end_at,
        slot.status::text AS status
      FROM mod_scheduling.slot AS slot
      JOIN mod_scheduling.resource AS resource ON resource.id = slot.resource_id
      WHERE slot.tenant_id = current_setting('app.tenant_id', true)::uuid
        AND resource.tenant_id = current_setting('app.tenant_id', true)::uuid
    $view$;
    GRANT SELECT ON mod_merchant_reports.v_slot_utilization TO mod_merchant_reports_rls;
  END IF;

  IF to_regclass('core_commerce.order') IS NOT NULL THEN
    IF to_regclass('mod_front_desk.front_desk_order_link') IS NOT NULL THEN
      EXECUTE $view$
        CREATE OR REPLACE VIEW mod_merchant_reports.v_revenue_detail
        WITH (security_barrier = true) AS
        SELECT
          tenant.tenant_id,
          o.id AS order_id,
          CASE WHEN o.buyer_user_id IS NULL THEN NULL ELSE right(o.buyer_user_id::text, 4) END AS buyer_user_id_last4,
          o.paid_at AS original_paid_at,
          o.payable_fen AS gross_fen,
          CASE
            WHEN link.order_id IS NOT NULL OR o.metadata->>'source' = 'front_desk' OR o.payment_method = 'offline'
              THEN 'front_desk'
            ELSE 'platform'
          END AS source
        FROM core_commerce."order" AS o
        LEFT JOIN mod_front_desk.front_desk_order_link AS link ON link.order_id = o.id
        LEFT JOIN LATERAL (
          SELECT line.metadata
          FROM core_commerce.order_line AS line
          WHERE line.order_id = o.id
          ORDER BY line.id
          LIMIT 1
        ) AS first_line ON true
        CROSS JOIN LATERAL (
          SELECT COALESCE(
            link.tenant_id,
            CASE
              WHEN first_line.metadata->>'tenantId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                THEN (first_line.metadata->>'tenantId')::uuid
              ELSE NULL
            END
          ) AS tenant_id
        ) AS tenant
        WHERE o.paid_at IS NOT NULL
          AND tenant.tenant_id = current_setting('app.tenant_id', true)::uuid
      $view$;
    ELSE
      EXECUTE $view$
        CREATE OR REPLACE VIEW mod_merchant_reports.v_revenue_detail
        WITH (security_barrier = true) AS
        SELECT
          tenant.tenant_id,
          o.id AS order_id,
          CASE WHEN o.buyer_user_id IS NULL THEN NULL ELSE right(o.buyer_user_id::text, 4) END AS buyer_user_id_last4,
          o.paid_at AS original_paid_at,
          o.payable_fen AS gross_fen,
          CASE
            WHEN o.metadata->>'source' = 'front_desk' OR o.payment_method = 'offline' THEN 'front_desk'
            ELSE 'platform'
          END AS source
        FROM core_commerce."order" AS o
        LEFT JOIN LATERAL (
          SELECT line.metadata
          FROM core_commerce.order_line AS line
          WHERE line.order_id = o.id
          ORDER BY line.id
          LIMIT 1
        ) AS first_line ON true
        CROSS JOIN LATERAL (
          SELECT CASE
            WHEN first_line.metadata->>'tenantId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              THEN (first_line.metadata->>'tenantId')::uuid
            ELSE NULL
          END AS tenant_id
        ) AS tenant
        WHERE o.paid_at IS NOT NULL
          AND tenant.tenant_id = current_setting('app.tenant_id', true)::uuid
      $view$;
    END IF;
    GRANT SELECT ON mod_merchant_reports.v_revenue_detail TO mod_merchant_reports_rls;
  END IF;

  IF to_regclass('mod_classes.class_session') IS NOT NULL
     AND to_regclass('mod_classes.class_template') IS NOT NULL
     AND to_regclass('mod_coaching.coach_profile') IS NOT NULL THEN
    EXECUTE $view$
      CREATE OR REPLACE VIEW mod_merchant_reports.v_attendance_session
      WITH (security_barrier = true) AS
      SELECT
        session.tenant_id,
        (session.starts_at AT TIME ZONE 'Asia/Shanghai')::date AS business_date,
        session.id AS session_id,
        template.coach_profile_id,
        coach.staff_membership_id,
        coach.resource_id,
        COALESCE(enrolled.enrolled_count, 0)::int AS enrolled_count,
        COALESCE(checked.checkins_count, 0)::int AS checkins_count
      FROM mod_classes.class_session AS session
      JOIN mod_classes.class_template AS template ON template.id = session.template_id
      LEFT JOIN mod_coaching.coach_profile AS coach ON coach.id = template.coach_profile_id
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS enrolled_count
        FROM mod_classes.enrollment AS enrollment
        WHERE enrollment.session_id = session.id
          AND enrollment.tenant_id = session.tenant_id
          AND enrollment.status = 'enrolled'
      ) AS enrolled ON true
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS checkins_count
        FROM mod_classes.attendance AS attendance
        WHERE attendance.session_id = session.id
          AND attendance.tenant_id = session.tenant_id
      ) AS checked ON true
      WHERE session.status = 'scheduled'
        AND session.tenant_id = current_setting('app.tenant_id', true)::uuid
    $view$;
    GRANT SELECT ON mod_merchant_reports.v_attendance_session TO mod_merchant_reports_rls;
  END IF;

  IF to_regclass('mod_packages.member_package') IS NOT NULL AND to_regclass('mod_packages.package_product') IS NOT NULL THEN
    EXECUTE $view$
      CREATE OR REPLACE VIEW mod_merchant_reports.v_package_liability
      WITH (security_barrier = true) AS
      SELECT
        member_package.tenant_id,
        member_package.product_id,
        member_package.id AS member_package_id,
        member_package.session_balance,
        product.price_fen,
        product.session_count
      FROM mod_packages.member_package AS member_package
      JOIN mod_packages.package_product AS product ON product.id = member_package.product_id
      WHERE member_package.status = 'active'
        AND member_package.tenant_id = current_setting('app.tenant_id', true)::uuid
        AND product.tenant_id = current_setting('app.tenant_id', true)::uuid
    $view$;
    GRANT SELECT ON mod_merchant_reports.v_package_liability TO mod_merchant_reports_rls;
  END IF;
END
$func$;

REVOKE ALL ON FUNCTION mod_merchant_reports.refresh_views() FROM PUBLIC;

SELECT mod_merchant_reports.refresh_views();
