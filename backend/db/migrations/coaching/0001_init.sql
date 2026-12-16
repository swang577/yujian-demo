CREATE SCHEMA IF NOT EXISTS mod_coaching;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_coaching_rls') THEN
    CREATE ROLE mod_coaching_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_coaching_rls TO CURRENT_USER;

CREATE TYPE mod_coaching.coach_status AS ENUM ('active', 'inactive');

CREATE TYPE mod_coaching.lesson_type AS ENUM ('trial', 'private');

CREATE TYPE mod_coaching.lesson_status AS ENUM ('confirmed', 'checked_in', 'cancelled');

CREATE TYPE mod_coaching.hold_status AS ENUM ('open', 'attached', 'consumed', 'released');

CREATE TABLE mod_coaching.coach_profile (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  staff_membership_id uuid NOT NULL,
  sport_id text NOT NULL,
  credential text NOT NULL,
  years_experience integer NOT NULL,
  hourly_rate_fen integer NOT NULL,
  district_label text NOT NULL,
  bio text,
  rating_display numeric(8, 2),
  resource_id uuid,
  allowed_slot_multiples integer[] NOT NULL DEFAULT '{1,2}',
  status mod_coaching.coach_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coach_profile_staff_membership_uq UNIQUE (staff_membership_id),
  CONSTRAINT coach_profile_staff_membership_fk FOREIGN KEY (staff_membership_id) REFERENCES core_tenancy.staff_membership (id),
  CONSTRAINT coach_profile_years_chk CHECK (years_experience >= 0),
  CONSTRAINT coach_profile_rate_chk CHECK (hourly_rate_fen > 0),
  CONSTRAINT coach_profile_credential_chk CHECK (char_length(credential) > 0),
  CONSTRAINT coach_profile_district_chk CHECK (char_length(district_label) > 0),
  CONSTRAINT coach_profile_rating_chk CHECK (rating_display IS NULL OR rating_display >= 0),
  CONSTRAINT coach_profile_multiples_chk CHECK (cardinality(allowed_slot_multiples) BETWEEN 1 AND 8)
);

CREATE INDEX coach_profile_tenant_status_idx ON mod_coaching.coach_profile (tenant_id, status);

CREATE TABLE mod_coaching.lesson_booking (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  coach_profile_id uuid NOT NULL REFERENCES mod_coaching.coach_profile (id),
  buyer_user_id uuid NOT NULL,
  member_id uuid,
  lesson_type mod_coaching.lesson_type NOT NULL,
  order_id uuid NOT NULL,
  slot_ids uuid[] NOT NULL,
  status mod_coaching.lesson_status NOT NULL,
  checked_in_at timestamptz,
  check_in_override boolean NOT NULL DEFAULT false,
  check_in_override_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lesson_booking_slots_chk CHECK (cardinality(slot_ids) > 0),
  CONSTRAINT lesson_booking_override_chk CHECK (
    check_in_override = false
    OR (check_in_override_reason IS NOT NULL AND char_length(check_in_override_reason) > 0)
  )
);

CREATE UNIQUE INDEX lesson_booking_order_id_idx ON mod_coaching.lesson_booking (order_id);

CREATE INDEX lesson_booking_coach_profile_idx ON mod_coaching.lesson_booking (coach_profile_id);

CREATE TABLE mod_coaching.lesson_hold (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  coach_profile_id uuid NOT NULL REFERENCES mod_coaching.coach_profile (id),
  buyer_user_id uuid NOT NULL,
  member_id uuid,
  lesson_booking_id uuid NOT NULL UNIQUE,
  lesson_type mod_coaching.lesson_type NOT NULL,
  order_id uuid,
  slot_ids uuid[] NOT NULL,
  resource_id uuid NOT NULL,
  price_fen integer NOT NULL,
  slot_snapshot jsonb NOT NULL,
  status mod_coaching.hold_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lesson_hold_price_chk CHECK (price_fen >= 0),
  CONSTRAINT lesson_hold_slots_chk CHECK (cardinality(slot_ids) > 0)
);

CREATE INDEX lesson_hold_order_idx ON mod_coaching.lesson_hold (order_id);

CREATE TABLE mod_coaching.check_in_token (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES mod_coaching.lesson_booking (id) ON DELETE CASCADE,
  version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  UNIQUE (booking_id, version)
);

ALTER TABLE mod_coaching.coach_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_coaching.lesson_booking ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_coaching.lesson_hold ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_coaching.check_in_token ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_coaching.coach_profile
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_coaching.lesson_booking
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_coaching.lesson_hold
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_coaching.check_in_token
  USING (
    EXISTS (
      SELECT 1 FROM mod_coaching.lesson_booking AS booking
      WHERE booking.id = check_in_token.booking_id
        AND booking.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM mod_coaching.lesson_booking AS booking
      WHERE booking.id = check_in_token.booking_id
        AND booking.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  );

GRANT USAGE ON SCHEMA mod_coaching TO mod_coaching_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_coaching TO mod_coaching_rls;
GRANT USAGE ON SCHEMA kernel TO mod_coaching_rls;
GRANT INSERT ON kernel.event_outbox TO mod_coaching_rls;
GRANT INSERT ON kernel.audit_log TO mod_coaching_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_coaching_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_coaching_rls;
GRANT SELECT, REFERENCES ON core_tenancy.staff_membership TO mod_coaching_rls;
GRANT SELECT ON core_tenancy.merchant TO mod_coaching_rls;
GRANT SELECT, REFERENCES ON core_tenancy.location TO mod_coaching_rls;
GRANT USAGE ON SCHEMA core_sports TO mod_coaching_rls;
GRANT SELECT ON core_sports.sports TO mod_coaching_rls;
GRANT USAGE ON SCHEMA core_identity TO mod_coaching_rls;
GRANT SELECT ON core_identity.users TO mod_coaching_rls;
GRANT USAGE ON SCHEMA core_profiles TO mod_coaching_rls;
GRANT SELECT ON core_profiles.members TO mod_coaching_rls;
GRANT SELECT ON core_profiles.households TO mod_coaching_rls;
