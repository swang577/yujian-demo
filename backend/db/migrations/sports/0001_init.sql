CREATE SCHEMA IF NOT EXISTS core_sports;

CREATE TYPE core_sports.guide_locale AS ENUM ('zh-CN', 'en');

CREATE TABLE core_sports.sports (
  id text PRIMARY KEY,
  name_zh text NOT NULL,
  name_en text NOT NULL,
  open boolean NOT NULL,
  sort_order int NOT NULL,
  icon_key text NOT NULL
);

CREATE INDEX sports_open_sort_idx ON core_sports.sports (open, sort_order);

CREATE TABLE core_sports.level_scales (
  id uuid PRIMARY KEY,
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  scale_key text NOT NULL,
  min int NOT NULL,
  max int NOT NULL,
  labels jsonb NOT NULL,
  UNIQUE (sport_id, scale_key)
);

CREATE TABLE core_sports.sport_profile_schemas (
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  version text NOT NULL,
  json_schema jsonb NOT NULL,
  effective_at timestamptz NOT NULL,
  PRIMARY KEY (sport_id, version)
);

CREATE OR REPLACE FUNCTION core_sports.forbid_schema_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for table sport_profile_schemas' USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER sport_profile_schemas_immutable
  BEFORE UPDATE OR DELETE ON core_sports.sport_profile_schemas
  FOR EACH ROW EXECUTE FUNCTION core_sports.forbid_schema_mutation();

CREATE TABLE core_sports.sport_guides (
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  locale core_sports.guide_locale NOT NULL,
  what text NOT NULL,
  who text NOT NULL,
  types jsonb NOT NULL,
  costs jsonb NOT NULL,
  faq jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sport_id, locale)
);

CREATE TABLE core_sports.sport_notify_requests (
  id uuid PRIMARY KEY,
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  account_id uuid,
  phone_hash char(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sport_notify_target CHECK (account_id IS NOT NULL OR phone_hash IS NOT NULL)
);

CREATE INDEX sport_notify_phone_idx ON core_sports.sport_notify_requests (sport_id, phone_hash);

CREATE UNIQUE INDEX sport_notify_account_idx ON core_sports.sport_notify_requests (sport_id, account_id) WHERE account_id IS NOT NULL;

CREATE UNIQUE INDEX sport_notify_phone_unique_idx ON core_sports.sport_notify_requests (sport_id, phone_hash) WHERE phone_hash IS NOT NULL;
