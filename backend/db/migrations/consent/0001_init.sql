CREATE SCHEMA IF NOT EXISTS core_consent;

CREATE TYPE core_consent.document_locale AS ENUM ('zh', 'en');

CREATE TYPE core_consent.key_status AS ENUM ('active', 'retired');

CREATE TYPE core_consent.ledger_action AS ENUM ('accept', 'withdraw');

CREATE TYPE core_consent.sensitive_category AS ENUM ('location', 'health_device', 'id_number');

CREATE TYPE core_consent.dsr_type AS ENUM ('export', 'deletion');

CREATE TYPE core_consent.dsr_status AS ENUM ('pending', 'processing', 'completed', 'rejected');

CREATE TABLE core_consent.legal_documents (
  document_id text NOT NULL,
  version text NOT NULL,
  locale core_consent.document_locale NOT NULL,
  title text NOT NULL,
  body_md text NOT NULL,
  material_change boolean NOT NULL,
  effective_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by text NOT NULL,
  PRIMARY KEY (document_id, version, locale)
);

CREATE OR REPLACE FUNCTION core_consent.forbid_legal_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for table legal_documents' USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER legal_documents_immutable
  BEFORE UPDATE OR DELETE ON core_consent.legal_documents
  FOR EACH ROW EXECUTE FUNCTION core_consent.forbid_legal_mutation();

CREATE TABLE core_consent.encryption_keys (
  key_id text PRIMARY KEY,
  status core_consent.key_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);

CREATE UNIQUE INDEX encryption_keys_one_active ON core_consent.encryption_keys (status) WHERE status = 'active';

CREATE TABLE core_consent.consent_ledger (
  id bigserial PRIMARY KEY,
  subject_user_id uuid NOT NULL,
  subject_member_id uuid,
  document_id text NOT NULL,
  document_version text NOT NULL,
  action core_consent.ledger_action NOT NULL,
  category text,
  locale text NOT NULL,
  ip_hash char(64) NOT NULL,
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX consent_ledger_subject_idx ON core_consent.consent_ledger (subject_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION core_consent.forbid_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for table consent_ledger' USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER consent_ledger_append_only
  BEFORE UPDATE OR DELETE ON core_consent.consent_ledger
  FOR EACH ROW EXECUTE FUNCTION core_consent.forbid_ledger_mutation();

REVOKE UPDATE, DELETE ON core_consent.consent_ledger FROM PUBLIC;

CREATE TABLE core_consent.guardian_child_consents (
  id uuid PRIMARY KEY,
  guardian_user_id uuid NOT NULL,
  child_member_id uuid NOT NULL,
  ledger_id bigint NOT NULL REFERENCES core_consent.consent_ledger (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX guardian_child_member_idx ON core_consent.guardian_child_consents (child_member_id);

CREATE TABLE core_consent.sensitive_consents (
  user_id uuid NOT NULL,
  member_id uuid,
  category core_consent.sensitive_category NOT NULL,
  granted_at timestamptz NOT NULL,
  withdrawn_at timestamptz,
  PRIMARY KEY (user_id, category)
);

CREATE TABLE core_consent.dsr_requests (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  type core_consent.dsr_type NOT NULL,
  status core_consent.dsr_status NOT NULL,
  due_at timestamptz NOT NULL,
  completed_at timestamptz,
  artifact_url text,
  checkpoints jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dsr_requests_user_status_idx ON core_consent.dsr_requests (user_id, status);

CREATE UNIQUE INDEX dsr_one_open_request ON core_consent.dsr_requests (user_id, type)
  WHERE status IN ('pending', 'processing');

CREATE TABLE core_consent.dsr_artifacts (
  request_id uuid PRIMARY KEY REFERENCES core_consent.dsr_requests (id),
  ciphertext bytea NOT NULL,
  key_id text NOT NULL,
  nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_consent.encrypted_fields (
  id uuid PRIMARY KEY,
  owner_type text NOT NULL,
  owner_id text NOT NULL,
  field_name text NOT NULL,
  ciphertext bytea NOT NULL,
  key_id text NOT NULL,
  nonce bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_consent.device_data_purges (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  member_id uuid,
  purge_due_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
