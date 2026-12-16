CREATE SCHEMA IF NOT EXISTS core_identity;

CREATE TYPE core_identity.real_name_status AS ENUM ('unverified', 'phone_verified');

CREATE TYPE core_identity.platform_role AS ENUM (
  'athlete',
  'guardian',
  'coach',
  'merchant_staff',
  'platform_admin',
  'ops'
);

CREATE TYPE core_identity.device_platform AS ENUM ('ios', 'android', 'web_merchant', 'web_admin');

CREATE TABLE core_identity.users (
  id uuid PRIMARY KEY,
  phone_ciphertext bytea,
  phone_key_id text,
  phone_iv bytea,
  phone_hash char(64) UNIQUE,
  phone_verified_at timestamptz,
  real_name_status core_identity.real_name_status NOT NULL DEFAULT 'unverified',
  display_name text,
  anonymized_at timestamptz,
  deletion_scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_identity.user_roles (
  user_id uuid NOT NULL REFERENCES core_identity.users (id),
  role core_identity.platform_role NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE core_identity.device_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core_identity.users (id),
  label text NOT NULL,
  platform core_identity.device_platform NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ip_hash char(64) NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX device_sessions_user_idx ON core_identity.device_sessions (user_id, created_at DESC);

CREATE TABLE core_identity.refresh_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core_identity.users (id),
  family_id uuid NOT NULL,
  token_hash char(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid,
  device_session_id uuid NOT NULL REFERENCES core_identity.device_sessions (id)
);

CREATE INDEX refresh_tokens_user_revoked_idx ON core_identity.refresh_tokens (user_id, revoked_at);

CREATE UNIQUE INDEX refresh_tokens_hash_idx ON core_identity.refresh_tokens (token_hash);

CREATE TABLE core_identity.sms_otp_challenges (
  id uuid PRIMARY KEY,
  phone_hash char(64) NOT NULL,
  code_hash char(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sms_otp_phone_created_idx ON core_identity.sms_otp_challenges (phone_hash, created_at DESC);
