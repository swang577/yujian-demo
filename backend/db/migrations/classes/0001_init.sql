CREATE SCHEMA IF NOT EXISTS mod_classes;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_classes_rls') THEN
    CREATE ROLE mod_classes_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_classes_rls TO CURRENT_USER;

CREATE TYPE mod_classes.template_status AS ENUM ('active', 'archived');

CREATE TYPE mod_classes.session_status AS ENUM ('scheduled', 'cancelled');

CREATE TYPE mod_classes.enrollment_mode AS ENUM ('single_session', 'term');

CREATE TYPE mod_classes.enrollment_status AS ENUM ('enrolled', 'cancelled');

CREATE TYPE mod_classes.attendance_method AS ENUM ('staff', 'qr', 'override');

CREATE TABLE mod_classes.class_template (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  sport_id text NOT NULL,
  coach_profile_id uuid NOT NULL,
  location_id uuid NOT NULL,
  capacity integer NOT NULL,
  level_label text NOT NULL,
  description text NOT NULL DEFAULT '',
  rrule text,
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  status mod_classes.template_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT class_template_name_chk CHECK (char_length(name) > 0),
  CONSTRAINT class_template_capacity_chk CHECK (capacity > 0),
  CONSTRAINT class_template_level_chk CHECK (char_length(level_label) > 0),
  CONSTRAINT class_template_timezone_chk CHECK (timezone = 'Asia/Shanghai'),
  CONSTRAINT class_template_coach_fk FOREIGN KEY (coach_profile_id) REFERENCES mod_coaching.coach_profile (id),
  CONSTRAINT class_template_location_fk FOREIGN KEY (location_id) REFERENCES core_tenancy.location (id)
);

CREATE INDEX class_template_tenant_idx ON mod_classes.class_template (tenant_id);

CREATE TABLE mod_classes.class_session (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES mod_classes.class_template (id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  capacity integer NOT NULL,
  enrolled_count integer NOT NULL DEFAULT 0,
  status mod_classes.session_status NOT NULL DEFAULT 'scheduled',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT class_session_time_chk CHECK (ends_at > starts_at),
  CONSTRAINT class_session_capacity_chk CHECK (capacity > 0),
  CONSTRAINT class_session_enrolled_chk CHECK (enrolled_count >= 0 AND enrolled_count <= capacity),
  CONSTRAINT class_session_template_start_uq UNIQUE (template_id, starts_at)
);

CREATE INDEX class_session_tenant_start_idx ON mod_classes.class_session (tenant_id, starts_at);

CREATE INDEX class_session_template_idx ON mod_classes.class_session (template_id, starts_at);

CREATE TABLE mod_classes.enrollment (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES mod_classes.class_session (id),
  member_id uuid NOT NULL,
  guardian_user_id uuid,
  mode mod_classes.enrollment_mode NOT NULL,
  term_enrollment_id uuid,
  status mod_classes.enrollment_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT enrollment_session_member_uq UNIQUE (session_id, member_id)
);

CREATE INDEX enrollment_term_idx ON mod_classes.enrollment (term_enrollment_id);

CREATE TABLE mod_classes.attendance (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES mod_classes.class_session (id),
  member_id uuid NOT NULL,
  checked_in_at timestamptz NOT NULL,
  method mod_classes.attendance_method NOT NULL,
  override_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_session_member_uq UNIQUE (session_id, member_id),
  CONSTRAINT attendance_override_chk CHECK (
    method <> 'override'
    OR (override_reason IS NOT NULL AND char_length(override_reason) > 0)
  )
);

CREATE INDEX attendance_session_idx ON mod_classes.attendance (session_id);

-- Rotating QR versions, same pattern as court booking and coaching. The signed payload never includes a phone number.
CREATE TABLE mod_classes.check_in_token (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES mod_classes.class_session (id) ON DELETE CASCADE,
  member_id uuid NOT NULL,
  version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  UNIQUE (session_id, member_id, version)
);

-- Records that attendance.missed was published so the job does not emit it twice after outbox retention.
CREATE TABLE mod_classes.missed_notice (
  session_id uuid NOT NULL REFERENCES mod_classes.class_session (id),
  member_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  emitted_at timestamptz NOT NULL,
  PRIMARY KEY (session_id, member_id)
);

ALTER TABLE mod_classes.class_template ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_classes.class_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_classes.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_classes.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_classes.check_in_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_classes.missed_notice ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_classes.class_template
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_classes.class_session
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_classes.enrollment
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_classes.attendance
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_classes.check_in_token
  USING (
    EXISTS (
      SELECT 1 FROM mod_classes.class_session AS session
      WHERE session.id = check_in_token.session_id
        AND session.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM mod_classes.class_session AS session
      WHERE session.id = check_in_token.session_id
        AND session.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  );

CREATE POLICY tenant_isolation ON mod_classes.missed_notice
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_classes TO mod_classes_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_classes TO mod_classes_rls;
GRANT USAGE ON SCHEMA kernel TO mod_classes_rls;
GRANT INSERT ON kernel.event_outbox TO mod_classes_rls;
GRANT INSERT ON kernel.audit_log TO mod_classes_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_classes_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_classes_rls;
GRANT SELECT, REFERENCES ON core_tenancy.location TO mod_classes_rls;
GRANT SELECT ON core_tenancy.merchant TO mod_classes_rls;
GRANT SELECT ON core_tenancy.staff_membership TO mod_classes_rls;
GRANT USAGE ON SCHEMA mod_coaching TO mod_classes_rls;
GRANT SELECT, REFERENCES ON mod_coaching.coach_profile TO mod_classes_rls;
GRANT USAGE ON SCHEMA core_sports TO mod_classes_rls;
GRANT SELECT ON core_sports.sports TO mod_classes_rls;
GRANT USAGE ON SCHEMA core_profiles TO mod_classes_rls;
GRANT SELECT ON core_profiles.members TO mod_classes_rls;
GRANT SELECT ON core_profiles.households TO mod_classes_rls;
GRANT USAGE ON SCHEMA core_consent TO mod_classes_rls;
GRANT SELECT ON core_consent.guardian_child_consents TO mod_classes_rls;
