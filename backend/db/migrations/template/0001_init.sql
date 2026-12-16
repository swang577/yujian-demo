CREATE SCHEMA IF NOT EXISTS mod_template;

CREATE TABLE IF NOT EXISTS mod_template.pings (
  id uuid PRIMARY KEY,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mod_template.handled (
  event_id uuid PRIMARY KEY,
  handled_at timestamptz NOT NULL DEFAULT now()
);
