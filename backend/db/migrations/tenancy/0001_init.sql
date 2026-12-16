CREATE SCHEMA IF NOT EXISTS core_tenancy;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_tenancy_rls') THEN
    CREATE ROLE core_tenancy_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT core_tenancy_rls TO CURRENT_USER;

CREATE TYPE core_tenancy.merchant_type AS ENUM ('club', 'venue', 'store', 'organizer');

CREATE TYPE core_tenancy.merchant_status AS ENUM ('draft', 'submitted', 'verified', 'suspended');

CREATE TYPE core_tenancy.staff_role AS ENUM ('owner', 'manager', 'front_desk', 'coach');

CREATE TYPE core_tenancy.membership_status AS ENUM ('active', 'inactive');

CREATE TABLE core_tenancy.legal_entity (
  id uuid PRIMARY KEY,
  legal_name text NOT NULL,
  uscc_ciphertext bytea,
  uscc_key_id text,
  business_license_asset_id uuid,
  legal_representative_name text,
  contact_phone_e164 text,
  bank_account_name text,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT legal_entity_uscc_pair CHECK ((uscc_ciphertext IS NULL) = (uscc_key_id IS NULL))
);

CREATE INDEX legal_entity_legal_name_idx ON core_tenancy.legal_entity (legal_name);

CREATE TABLE core_tenancy.merchant (
  id uuid PRIMARY KEY,
  legal_entity_id uuid NOT NULL REFERENCES core_tenancy.legal_entity (id),
  type core_tenancy.merchant_type NOT NULL,
  display_name text NOT NULL,
  status core_tenancy.merchant_status NOT NULL DEFAULT 'draft',
  submitted_at timestamptz,
  verified_at timestamptz,
  suspended_at timestamptz,
  suspension_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX merchant_status_idx ON core_tenancy.merchant (status);

CREATE INDEX merchant_type_idx ON core_tenancy.merchant (type);

CREATE INDEX merchant_legal_entity_idx ON core_tenancy.merchant (legal_entity_id);

CREATE TABLE core_tenancy.location (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES core_tenancy.merchant (id),
  name text NOT NULL,
  address_line text NOT NULL,
  district_code text,
  city_code text,
  province_code text,
  postal_code text,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  amap_place_id text,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_latitude_chk CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT location_longitude_chk CHECK (longitude BETWEEN -180 AND 180)
);

CREATE UNIQUE INDEX location_one_primary_idx ON core_tenancy.location (tenant_id) WHERE is_primary;

CREATE INDEX location_geo_idx ON core_tenancy.location USING gist (point(longitude, latitude));

CREATE TABLE core_tenancy.staff_membership (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES core_tenancy.merchant (id),
  user_id uuid NOT NULL,
  role core_tenancy.staff_role NOT NULL,
  status core_tenancy.membership_status NOT NULL DEFAULT 'active',
  invited_by_membership_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX staff_membership_tenant_user_idx ON core_tenancy.staff_membership (tenant_id, user_id);

CREATE INDEX staff_membership_tenant_role_idx ON core_tenancy.staff_membership (tenant_id, role);

CREATE INDEX staff_membership_user_idx ON core_tenancy.staff_membership (user_id);

ALTER TABLE core_tenancy.staff_membership
  ADD CONSTRAINT staff_membership_invited_by_fk
  FOREIGN KEY (invited_by_membership_id) REFERENCES core_tenancy.staff_membership (id);

CREATE TABLE core_tenancy.staff_invitation (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES core_tenancy.merchant (id),
  phone_e164 text NOT NULL,
  role core_tenancy.staff_role NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_user_id uuid,
  invitee_user_id uuid,
  created_by_membership_id uuid NOT NULL REFERENCES core_tenancy.staff_membership (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX staff_invitation_active_phone_idx
  ON core_tenancy.staff_invitation (tenant_id, phone_e164)
  WHERE accepted_at IS NULL;

CREATE INDEX staff_invitation_expires_idx ON core_tenancy.staff_invitation (expires_at);

CREATE INDEX staff_invitation_invitee_idx ON core_tenancy.staff_invitation (invitee_user_id)
  WHERE invitee_user_id IS NOT NULL AND accepted_at IS NULL;

ALTER TABLE core_tenancy.location ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON core_tenancy.location
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE core_tenancy.staff_membership ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON core_tenancy.staff_membership
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE core_tenancy.staff_invitation ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON core_tenancy.staff_invitation
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE core_tenancy.merchant ENABLE ROW LEVEL SECURITY;

CREATE POLICY merchant_select ON core_tenancy.merchant
  FOR SELECT
  USING (id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY merchant_insert ON core_tenancy.merchant
  FOR INSERT
  WITH CHECK (id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY merchant_update ON core_tenancy.merchant
  FOR UPDATE
  USING (
    id = current_setting('app.tenant_id', true)::uuid
    AND current_setting('app.tenant_role', true) IN ('owner', 'manager')
  )
  WITH CHECK (
    id = current_setting('app.tenant_id', true)::uuid
    AND current_setting('app.tenant_role', true) IN ('owner', 'manager')
  );

GRANT USAGE ON SCHEMA core_tenancy TO core_tenancy_rls;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core_tenancy TO core_tenancy_rls;

GRANT USAGE ON SCHEMA kernel TO core_tenancy_rls;

GRANT INSERT ON kernel.event_outbox TO core_tenancy_rls;

GRANT INSERT ON kernel.audit_log TO core_tenancy_rls;

GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO core_tenancy_rls;
