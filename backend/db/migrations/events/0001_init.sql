-- G1 games and signup. tenant_id is the hosting club on every row.
CREATE SCHEMA IF NOT EXISTS mod_events;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_events_rls') THEN
    CREATE ROLE mod_events_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_events_public_rls') THEN
    CREATE ROLE mod_events_public_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_events_rls TO CURRENT_USER;
GRANT mod_events_public_rls TO CURRENT_USER;
-- An event is public only while its host venue is: anonymous event reads join the clubs rows that role can already see.
GRANT mod_clubs_public_rls TO mod_events_public_rls;

CREATE TYPE mod_events.event_kind AS ENUM ('game', 'tournament');
CREATE TYPE mod_events.event_status AS ENUM ('draft', 'published', 'completed', 'cancelled');
CREATE TYPE mod_events.entry_status AS ENUM ('invited', 'pending_payment', 'confirmed', 'waitlisted', 'offered', 'cancelled');

CREATE TABLE mod_events.event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  venue_id uuid NOT NULL,
  kind mod_events.event_kind NOT NULL,
  sport_id text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  rated boolean NOT NULL DEFAULT false,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  signup_opens_at timestamptz NOT NULL,
  signup_closes_at timestamptz NOT NULL,
  refund_cutoff_hours integer NOT NULL DEFAULT 24,
  creator_type text NOT NULL,
  creator_user_id uuid NOT NULL,
  status mod_events.event_status NOT NULL,
  hidden boolean NOT NULL DEFAULT false,
  cancel_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_sport_chk CHECK (sport_id IN ('badminton', 'fencing')),
  CONSTRAINT event_title_chk CHECK (char_length(title) BETWEEN 2 AND 80),
  CONSTRAINT event_description_chk CHECK (char_length(description) <= 2000),
  CONSTRAINT event_times_chk CHECK (ends_at > starts_at AND signup_closes_at <= starts_at AND signup_opens_at < signup_closes_at),
  CONSTRAINT event_cutoff_chk CHECK (refund_cutoff_hours BETWEEN 0 AND 336),
  CONSTRAINT event_creator_chk CHECK (creator_type IN ('player', 'club'))
);

CREATE INDEX event_listing_idx ON mod_events.event (status, sport_id, starts_at);
CREATE INDEX event_tenant_idx ON mod_events.event (tenant_id, starts_at);
CREATE INDEX event_creator_idx ON mod_events.event (creator_user_id);

CREATE TABLE mod_events.division (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES mod_events.event (id) ON DELETE CASCADE,
  name text NOT NULL,
  discipline text NOT NULL,
  gender_rule text NOT NULL DEFAULT 'open',
  entry_unit text NOT NULL DEFAULT 'person',
  birth_date_from date,
  birth_date_to date,
  level_min integer,
  level_max integer,
  capacity integer NOT NULL,
  taken_count integer NOT NULL DEFAULT 0,
  waitlist_seq bigint NOT NULL DEFAULT 0,
  fee_fen integer NOT NULL DEFAULT 0,
  CONSTRAINT division_discipline_chk CHECK (discipline IN ('singles', 'doubles')),
  CONSTRAINT division_gender_chk CHECK (gender_rule IN ('open', 'men', 'women', 'mixed')),
  CONSTRAINT division_unit_chk CHECK (entry_unit IN ('person', 'pair')),
  CONSTRAINT division_pair_chk CHECK (entry_unit <> 'pair' OR discipline = 'doubles'),
  CONSTRAINT division_mixed_chk CHECK (gender_rule <> 'mixed' OR discipline = 'doubles'),
  CONSTRAINT division_capacity_chk CHECK (capacity BETWEEN 1 AND 512),
  CONSTRAINT division_taken_chk CHECK (taken_count BETWEEN 0 AND capacity),
  CONSTRAINT division_fee_chk CHECK (fee_fen BETWEEN 0 AND 500000)
);

CREATE INDEX division_event_idx ON mod_events.division (event_id);

CREATE TABLE mod_events.registration (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES mod_events.event (id),
  owner_user_id uuid NOT NULL,
  source text NOT NULL,
  order_id uuid,
  hold_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT registration_source_chk CHECK (source IN ('self', 'household', 'club', 'partner')),
  CONSTRAINT registration_order_uq UNIQUE (order_id)
);

CREATE INDEX registration_owner_idx ON mod_events.registration (owner_user_id);

CREATE TABLE mod_events.entry (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  registration_id uuid NOT NULL REFERENCES mod_events.registration (id),
  event_id uuid NOT NULL REFERENCES mod_events.event (id),
  division_id uuid NOT NULL REFERENCES mod_events.division (id),
  status mod_events.entry_status NOT NULL,
  fee_fen integer NOT NULL DEFAULT 0,
  queue_seq bigint,
  expires_at timestamptz,
  cancel_reason text,
  refund_status text NOT NULL DEFAULT 'none',
  placement integer,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entry_fee_chk CHECK (fee_fen >= 0),
  CONSTRAINT entry_refund_chk CHECK (refund_status IN ('none', 'requested', 'done'))
);

CREATE INDEX entry_division_idx ON mod_events.entry (division_id, status, queue_seq);
CREATE INDEX entry_event_idx ON mod_events.entry (event_id);
CREATE INDEX entry_registration_idx ON mod_events.entry (registration_id);

-- member_id and user_id point into C1/C3 without foreign keys. No name, phone or birth date is copied here.
CREATE TABLE mod_events.entry_player (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  entry_id uuid NOT NULL REFERENCES mod_events.entry (id),
  division_id uuid NOT NULL REFERENCES mod_events.division (id),
  member_id uuid,
  user_id uuid,
  position integer NOT NULL DEFAULT 1,
  consent text NOT NULL DEFAULT 'accepted',
  invite_hash text,
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT entry_player_position_chk CHECK (position IN (1, 2)),
  CONSTRAINT entry_player_consent_chk CHECK (consent IN ('accepted', 'pending')),
  CONSTRAINT entry_player_invite_uq UNIQUE (invite_hash)
);

CREATE UNIQUE INDEX entry_player_live_member_uq ON mod_events.entry_player (division_id, member_id) WHERE active;
CREATE INDEX entry_player_user_idx ON mod_events.entry_player (user_id);
CREATE INDEX entry_player_entry_idx ON mod_events.entry_player (entry_id);

CREATE TABLE mod_events.report (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES mod_events.event (id),
  reporter_user_id uuid NOT NULL,
  reason text NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_reason_chk CHECK (reason IN ('spam', 'fraud', 'unsafe', 'abuse', 'other')),
  CONSTRAINT report_note_chk CHECK (char_length(note) <= 500),
  CONSTRAINT report_status_chk CHECK (status IN ('open', 'actioned', 'dismissed')),
  CONSTRAINT report_once_uq UNIQUE (event_id, reporter_user_id)
);

-- Used by the service connection only; no module role is granted access.
CREATE TABLE mod_events.idempotency (
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);

CREATE INDEX idempotency_created_idx ON mod_events.idempotency (created_at);

ALTER TABLE mod_events.event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.division ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.registration ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.entry_player ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.report ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_events.idempotency ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['event', 'division', 'registration', 'entry', 'entry_player', 'report'] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON mod_events.%I TO mod_events_rls
         USING (tenant_id = current_setting(''app.tenant_id'', true)::uuid)
         WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true)::uuid)', name);
  END LOOP;
END $$;

CREATE POLICY public_read ON mod_events.event
  FOR SELECT TO mod_events_public_rls
  USING (status IN ('published', 'completed') AND NOT hidden);

CREATE POLICY public_read ON mod_events.division
  FOR SELECT TO mod_events_public_rls
  USING (EXISTS (
    SELECT 1 FROM mod_events.event AS e
    WHERE e.id = division.event_id AND e.status IN ('published', 'completed') AND NOT e.hidden
  ));

GRANT USAGE ON SCHEMA mod_events TO mod_events_rls;
GRANT SELECT, INSERT, UPDATE ON
  mod_events.event, mod_events.division, mod_events.registration, mod_events.entry, mod_events.entry_player, mod_events.report
  TO mod_events_rls;
GRANT USAGE ON SCHEMA kernel TO mod_events_rls;
GRANT INSERT ON kernel.event_outbox TO mod_events_rls;
GRANT INSERT ON kernel.audit_log TO mod_events_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_events_rls;
-- Guardian, consent and eligibility checks run inside the signup transaction, under the same locks.
GRANT USAGE ON SCHEMA core_profiles TO mod_events_rls;
GRANT SELECT ON core_profiles.members, core_profiles.households TO mod_events_rls;
GRANT USAGE ON SCHEMA core_consent TO mod_events_rls;
GRANT SELECT ON core_consent.guardian_child_consents TO mod_events_rls;

GRANT USAGE ON SCHEMA mod_events TO mod_events_public_rls;
GRANT SELECT (id, tenant_id, venue_id, kind, sport_id, title, description, rated, starts_at, ends_at, signup_opens_at,
  signup_closes_at, refund_cutoff_hours, creator_type, status, hidden, version, created_at)
  ON mod_events.event TO mod_events_public_rls;
GRANT SELECT (id, tenant_id, event_id, name, discipline, gender_rule, entry_unit, birth_date_from, birth_date_to, level_min,
  level_max, capacity, taken_count, fee_fen)
  ON mod_events.division TO mod_events_public_rls;
