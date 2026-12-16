-- G0 public directory: a merchant-controlled published copy of C5 data. C5 tables and their RLS are unchanged.
CREATE SCHEMA IF NOT EXISTS mod_clubs;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_clubs_rls') THEN
    CREATE ROLE mod_clubs_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_clubs_public_rls') THEN
    CREATE ROLE mod_clubs_public_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_clubs_rls TO CURRENT_USER;
GRANT mod_clubs_public_rls TO CURRENT_USER;

CREATE TYPE mod_clubs.profile_status AS ENUM ('draft', 'published', 'hidden');

CREATE TYPE mod_clubs.venue_status AS ENUM ('published', 'hidden');

CREATE TYPE mod_clubs.hidden_by AS ENUM ('merchant', 'admin', 'system');

CREATE TABLE mod_clubs.club_profile (
  tenant_id uuid PRIMARY KEY,
  -- Empty while the first text is still waiting for moderation.
  display_name text NOT NULL DEFAULT '',
  intro text NOT NULL DEFAULT '',
  sports text[] NOT NULL,
  public_phone text,
  cover_asset_id uuid,
  accepts_player_ranked boolean NOT NULL DEFAULT true,
  status mod_clubs.profile_status NOT NULL DEFAULT 'draft',
  hidden_reason text,
  hidden_by mod_clubs.hidden_by,
  -- State before a platform hide, so an admin restore never publishes what the merchant had not published.
  restore_to mod_clubs.profile_status,
  pending_text jsonb,
  version integer NOT NULL DEFAULT 1,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT club_profile_name_chk CHECK (char_length(display_name) <= 60),
  CONSTRAINT club_profile_intro_chk CHECK (char_length(intro) <= 2000),
  CONSTRAINT club_profile_sports_chk CHECK (cardinality(sports) >= 1 AND sports <@ ARRAY['fencing', 'badminton']::text[]),
  CONSTRAINT club_profile_hidden_chk CHECK ((status = 'hidden') = (hidden_by IS NOT NULL)),
  CONSTRAINT club_profile_published_chk CHECK (status <> 'published' OR published_at IS NOT NULL)
);

CREATE INDEX club_profile_listing_idx ON mod_clubs.club_profile (published_at DESC, tenant_id DESC) WHERE status = 'published';

CREATE TABLE mod_clubs.venue (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL DEFAULT '',
  address_line text NOT NULL DEFAULT '',
  city_code text NOT NULL,
  district_code text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  sports text[] NOT NULL,
  unit_count integer,
  note text NOT NULL DEFAULT '',
  status mod_clubs.venue_status NOT NULL DEFAULT 'published',
  hidden_reason text,
  hidden_by mod_clubs.hidden_by,
  restore_to mod_clubs.venue_status,
  pending_text jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT venue_location_uq UNIQUE (location_id),
  CONSTRAINT venue_city_chk CHECK (city_code ~ '^[0-9]{6}$'),
  CONSTRAINT venue_district_chk CHECK (district_code ~ '^[0-9]{6}$'),
  CONSTRAINT venue_sports_chk CHECK (cardinality(sports) >= 1 AND sports <@ ARRAY['fencing', 'badminton']::text[]),
  CONSTRAINT venue_unit_count_chk CHECK (unit_count IS NULL OR unit_count BETWEEN 1 AND 200),
  CONSTRAINT venue_note_chk CHECK (char_length(note) <= 500),
  CONSTRAINT venue_hidden_chk CHECK ((status = 'hidden') = (hidden_by IS NOT NULL))
);

CREATE INDEX venue_tenant_idx ON mod_clubs.venue (tenant_id);

CREATE INDEX venue_region_idx ON mod_clubs.venue (city_code, district_code);

CREATE INDEX venue_sports_idx ON mod_clubs.venue USING gin (sports);

ALTER TABLE mod_clubs.club_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_clubs.venue ENABLE ROW LEVEL SECURITY;

-- Every policy names its role. A policy without TO would also apply to the anonymous role.
CREATE POLICY tenant_isolation ON mod_clubs.club_profile
  TO mod_clubs_rls
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_clubs.venue
  TO mod_clubs_rls
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY public_read ON mod_clubs.club_profile
  FOR SELECT
  TO mod_clubs_public_rls
  USING (status = 'published' AND display_name <> '');

-- A venue is public only while its club is public too.
CREATE POLICY public_read ON mod_clubs.venue
  FOR SELECT
  TO mod_clubs_public_rls
  USING (
    status = 'published'
    AND name <> ''
    AND EXISTS (
      SELECT 1 FROM mod_clubs.club_profile AS profile
      WHERE profile.tenant_id = venue.tenant_id AND profile.status = 'published'
    )
  );

GRANT USAGE ON SCHEMA mod_clubs TO mod_clubs_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_clubs TO mod_clubs_rls;
GRANT USAGE ON SCHEMA kernel TO mod_clubs_rls;
GRANT INSERT ON kernel.event_outbox TO mod_clubs_rls;
GRANT INSERT ON kernel.audit_log TO mod_clubs_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_clubs_rls;
GRANT USAGE ON SCHEMA core_tenancy TO mod_clubs_rls;
GRANT SELECT ON core_tenancy.location TO mod_clubs_rls;
GRANT SELECT ON core_tenancy.merchant TO mod_clubs_rls;

-- The anonymous role reads public columns only; held text, hide reasons and location ids stay out of reach.
GRANT USAGE ON SCHEMA mod_clubs TO mod_clubs_public_rls;
GRANT SELECT (tenant_id, display_name, intro, sports, public_phone, cover_asset_id, accepts_player_ranked, status, published_at)
  ON mod_clubs.club_profile TO mod_clubs_public_rls;
GRANT SELECT (id, tenant_id, name, address_line, city_code, district_code, latitude, longitude, sports, unit_count, note, status, created_at)
  ON mod_clubs.venue TO mod_clubs_public_rls;
