CREATE TABLE kernel.module_registry (
  id text PRIMARY KEY,
  version text NOT NULL,
  requires jsonb NOT NULL,
  publishes text[] NOT NULL,
  subscribes text[] NOT NULL,
  provides jsonb NOT NULL,
  enabled boolean NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kernel.feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kernel.enabled_modules_snapshot (
  id int PRIMARY KEY CHECK (id = 1),
  last_set text[] NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION kernel.forbid_audit_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for table audit_log' USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON kernel.audit_log
  FOR EACH ROW EXECUTE FUNCTION kernel.forbid_audit_mutation();

REVOKE UPDATE, DELETE ON kernel.audit_log FROM PUBLIC;
