-- E2/E3 results, ratings and boards. Match tables belong to the hosting club; ratings are platform-wide.
CREATE SCHEMA IF NOT EXISTS mod_rankings;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_rankings_rls') THEN
    CREATE ROLE mod_rankings_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_rankings_engine_rls') THEN
    CREATE ROLE mod_rankings_engine_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_rankings_rls TO CURRENT_USER;
GRANT mod_rankings_engine_rls TO CURRENT_USER;

CREATE TABLE mod_rankings.match (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL,
  division_id uuid,
  venue_id uuid NOT NULL,
  city_code text NOT NULL,
  sport_id text NOT NULL,
  discipline text NOT NULL,
  round_label text NOT NULL DEFAULT '',
  played_at timestamptz NOT NULL,
  outcome text NOT NULL,
  scores jsonb NOT NULL DEFAULT '[]'::jsonb,
  winner_side text NOT NULL,
  status text NOT NULL DEFAULT 'recorded',
  version integer NOT NULL DEFAULT 1,
  recorded_by uuid NOT NULL,
  client_key text NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT match_discipline_chk CHECK (discipline IN ('singles', 'doubles')),
  CONSTRAINT match_round_chk CHECK (char_length(round_label) <= 40),
  CONSTRAINT match_outcome_chk CHECK (outcome IN ('played', 'walkover', 'retired')),
  CONSTRAINT match_winner_chk CHECK (winner_side IN ('a', 'b')),
  CONSTRAINT match_status_chk CHECK (status IN ('recorded', 'voided')),
  CONSTRAINT match_client_key_uq UNIQUE (event_id, client_key)
);

CREATE INDEX match_partition_idx ON mod_rankings.match (sport_id, discipline, played_at, id);
CREATE INDEX match_tenant_idx ON mod_rankings.match (tenant_id);
CREATE INDEX match_event_idx ON mod_rankings.match (event_id);

CREATE TABLE mod_rankings.match_player (
  match_id uuid NOT NULL REFERENCES mod_rankings.match (id),
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('a', 'b')),
  position integer NOT NULL CHECK (position IN (1, 2)),
  PRIMARY KEY (match_id, member_id),
  CONSTRAINT match_player_seat_uq UNIQUE (match_id, side, position)
);

CREATE INDEX match_player_member_idx ON mod_rankings.match_player (member_id);

CREATE TABLE mod_rankings.match_revision (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  match_id uuid NOT NULL REFERENCES mod_rankings.match (id),
  version integer NOT NULL,
  before jsonb NOT NULL,
  after jsonb NOT NULL,
  reason text NOT NULL,
  actor_id uuid NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('staff', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX match_revision_match_idx ON mod_rankings.match_revision (match_id, version);

CREATE TABLE mod_rankings.rating (
  member_id uuid NOT NULL,
  sport_id text NOT NULL,
  discipline text NOT NULL,
  rating numeric(8, 2) NOT NULL,
  matches integer NOT NULL,
  wins integer NOT NULL,
  birth_year integer,
  last_match_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, sport_id, discipline)
);

CREATE INDEX rating_board_idx ON mod_rankings.rating (sport_id, discipline, rating DESC);

CREATE TABLE mod_rankings.rating_change (
  match_id uuid NOT NULL,
  member_id uuid NOT NULL,
  sport_id text NOT NULL,
  discipline text NOT NULL,
  before numeric(8, 2) NOT NULL,
  delta numeric(8, 2) NOT NULL,
  after numeric(8, 2) NOT NULL,
  k integer NOT NULL,
  PRIMARY KEY (match_id, member_id)
);

CREATE INDEX rating_change_member_idx ON mod_rankings.rating_change (member_id, sport_id, discipline);

CREATE TABLE mod_rankings.listing (
  member_id uuid PRIMARY KEY,
  public_code text NOT NULL UNIQUE,
  mode text NOT NULL DEFAULT 'default' CHECK (mode IN ('default', 'named', 'anonymous')),
  set_by_user_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mod_rankings.match ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_rankings.match_player ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_rankings.match_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_rankings.rating ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_rankings.rating_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_rankings.listing ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['match', 'match_player', 'match_revision'] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON mod_rankings.%I TO mod_rankings_rls
         USING (tenant_id = current_setting(''app.tenant_id'', true)::uuid)
         WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true)::uuid)', name);
  END LOOP;
END $$;

-- A rating replays every club's matches of one sport and discipline, so the engine reads across tenants.
CREATE POLICY engine_read ON mod_rankings.match FOR SELECT TO mod_rankings_engine_rls USING (true);
CREATE POLICY engine_read ON mod_rankings.match_player FOR SELECT TO mod_rankings_engine_rls USING (true);
CREATE POLICY engine_all ON mod_rankings.rating TO mod_rankings_engine_rls USING (true) WITH CHECK (true);
CREATE POLICY engine_all ON mod_rankings.rating_change TO mod_rankings_engine_rls USING (true) WITH CHECK (true);

GRANT USAGE ON SCHEMA mod_rankings TO mod_rankings_rls, mod_rankings_engine_rls;
GRANT SELECT, INSERT, UPDATE ON mod_rankings.match TO mod_rankings_rls;
GRANT SELECT, INSERT, DELETE ON mod_rankings.match_player TO mod_rankings_rls;
-- Append only: no role may rewrite history.
GRANT SELECT, INSERT ON mod_rankings.match_revision TO mod_rankings_rls;
GRANT SELECT ON mod_rankings.match, mod_rankings.match_player TO mod_rankings_engine_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON mod_rankings.rating, mod_rankings.rating_change TO mod_rankings_engine_rls;
