CREATE SCHEMA IF NOT EXISTS core_admin;

CREATE TABLE core_admin.counsel_opinion_record (
  id uuid PRIMARY KEY,
  reference text NOT NULL,
  recorded_by_admin_id uuid NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX counsel_opinion_record_created_idx ON core_admin.counsel_opinion_record (created_at);
