CREATE SCHEMA IF NOT EXISTS mod_guardian_notices;

CREATE TABLE mod_guardian_notices.notification_dedupe (
  event_id uuid NOT NULL,
  guardian_user_id uuid NOT NULL,
  template_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, guardian_user_id, template_key)
);
