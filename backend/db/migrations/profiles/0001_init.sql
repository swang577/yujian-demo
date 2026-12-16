CREATE SCHEMA IF NOT EXISTS core_profiles;

CREATE TYPE core_profiles.member_who AS ENUM ('self', 'child');

CREATE TYPE core_profiles.member_sex AS ENUM ('male', 'female', 'unspecified');

CREATE TYPE core_profiles.member_status AS ENUM ('pending_consent', 'active', 'archived');

CREATE TYPE core_profiles.body_fact AS ENUM ('height', 'weight', 'foot');

CREATE TYPE core_profiles.fact_source AS ENUM (
  'store_measured',
  'guardian_entered',
  'device_sync',
  'coach_measured',
  'booking_history'
);

CREATE TABLE core_profiles.households (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  primary_guardian_account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_profiles.members (
  id uuid PRIMARY KEY,
  household_id uuid NOT NULL REFERENCES core_profiles.households (id),
  account_id uuid,
  who core_profiles.member_who NOT NULL,
  display_name text NOT NULL,
  sex core_profiles.member_sex NOT NULL,
  date_of_birth date NOT NULL,
  status core_profiles.member_status NOT NULL,
  id_number_field_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX members_household_idx ON core_profiles.members (household_id);

CREATE UNIQUE INDEX members_one_self_idx ON core_profiles.members (household_id) WHERE who = 'self' AND status <> 'archived';

CREATE OR REPLACE FUNCTION core_profiles.enforce_member_limit() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  taken integer;
BEGIN
  IF NEW.status <> 'archived' THEN
    SELECT count(*) INTO taken
    FROM core_profiles.members
    WHERE household_id = NEW.household_id
      AND status <> 'archived'
      AND id <> NEW.id;
    IF taken >= 8 THEN
      RAISE EXCEPTION 'HOUSEHOLD_MEMBER_LIMIT' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER members_limit
  BEFORE INSERT OR UPDATE ON core_profiles.members
  FOR EACH ROW EXECUTE FUNCTION core_profiles.enforce_member_limit();

CREATE TABLE core_profiles.body_facts_current (
  member_id uuid PRIMARY KEY REFERENCES core_profiles.members (id),
  height_cm numeric,
  weight_kg numeric,
  foot_length_cm numeric,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_profiles.body_fact_history (
  id bigserial PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES core_profiles.members (id),
  fact core_profiles.body_fact NOT NULL,
  value numeric NOT NULL,
  source core_profiles.fact_source NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX body_fact_history_member_idx ON core_profiles.body_fact_history (member_id, fact, recorded_at DESC);

CREATE TABLE core_profiles.sport_profiles (
  member_id uuid NOT NULL REFERENCES core_profiles.members (id),
  sport_id text NOT NULL,
  fields jsonb NOT NULL,
  level_label text,
  schema_valid boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, sport_id)
);

CREATE TABLE core_profiles.profile_field_sources (
  id uuid PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES core_profiles.members (id),
  sport_id text,
  field_key text NOT NULL,
  display_label text NOT NULL,
  source core_profiles.fact_source NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_profiles.coach_view_grants (
  id uuid PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES core_profiles.members (id),
  guardian_account_id uuid NOT NULL,
  coach_account_id uuid NOT NULL,
  sport_id text NOT NULL,
  tenant_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX coach_view_grants_coach_idx ON core_profiles.coach_view_grants (coach_account_id, sport_id) WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX coach_view_grants_active_idx
  ON core_profiles.coach_view_grants (member_id, coach_account_id, sport_id, tenant_id)
  WHERE revoked_at IS NULL;
