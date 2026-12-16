CREATE TYPE core_admin.admin_status AS ENUM ('active', 'disabled');

CREATE TYPE core_admin.admin_role AS ENUM ('super_admin', 'ops', 'support', 'moderator');

CREATE TYPE core_admin.review_status AS ENUM ('pending', 'approved', 'rejected', 'suspended');

CREATE TABLE core_admin.admin_user (
  id uuid PRIMARY KEY,
  phone_ciphertext bytea NOT NULL,
  phone_key_id text NOT NULL,
  phone_iv bytea NOT NULL,
  phone_hash char(64) NOT NULL UNIQUE,
  display_name text NOT NULL,
  status core_admin.admin_status NOT NULL DEFAULT 'active',
  totp_secret_ciphertext bytea,
  totp_enabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_admin.admin_role_assignment (
  admin_user_id uuid NOT NULL REFERENCES core_admin.admin_user (id),
  role core_admin.admin_role NOT NULL,
  granted_by_admin_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_user_id, role)
);

CREATE INDEX admin_role_super_idx ON core_admin.admin_role_assignment (role) WHERE role = 'super_admin';

CREATE TABLE core_admin.admin_session (
  id uuid PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES core_admin.admin_user (id),
  refresh_token_hash char(64) NOT NULL UNIQUE,
  mfa_verified_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_session_user_idx ON core_admin.admin_session (admin_user_id);

CREATE TABLE core_admin.onboarding_review (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  status core_admin.review_status NOT NULL DEFAULT 'pending',
  reviewer_admin_id uuid,
  notes text,
  business_license_revealed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX onboarding_review_tenant_idx ON core_admin.onboarding_review (tenant_id, created_at DESC);

CREATE UNIQUE INDEX onboarding_review_one_pending_idx ON core_admin.onboarding_review (tenant_id) WHERE status = 'pending';

CREATE TABLE core_admin.pii_reveal_log (
  id uuid PRIMARY KEY,
  admin_user_id uuid NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  field text NOT NULL,
  justification text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX pii_reveal_admin_created_idx ON core_admin.pii_reveal_log (admin_user_id, created_at DESC);

CREATE TABLE core_admin.sms_otp_challenges (
  id uuid PRIMARY KEY,
  phone_hash char(64) NOT NULL,
  code_hash char(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_sms_otp_phone_created_idx ON core_admin.sms_otp_challenges (phone_hash, created_at DESC);
