CREATE SCHEMA IF NOT EXISTS core_notifications;

CREATE TYPE core_notifications.category AS ENUM (
  'critical',
  'security',
  'payment',
  'booking',
  'class',
  'attendance',
  'gear',
  'community',
  'marketing'
);

CREATE TYPE core_notifications.platform AS ENUM ('ios', 'android');

CREATE TYPE core_notifications.channel AS ENUM ('inbox', 'push', 'sms');

CREATE TABLE core_notifications.template (
  id uuid PRIMARY KEY,
  template_key text NOT NULL UNIQUE,
  module_id text NOT NULL,
  category core_notifications.category NOT NULL,
  title_zh text NOT NULL,
  title_en text NOT NULL,
  body_zh text NOT NULL,
  body_en text NOT NULL,
  deep_link_schema text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_notifications.inbox_message (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  category core_notifications.category NOT NULL,
  template_key text NOT NULL,
  payload jsonb NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  deep_link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX inbox_message_user_created_idx ON core_notifications.inbox_message (user_id, created_at DESC);

CREATE TABLE core_notifications.user_preference (
  user_id uuid NOT NULL,
  category core_notifications.category NOT NULL,
  push_enabled boolean NOT NULL,
  sms_enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category)
);

CREATE TABLE core_notifications.device_token (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  device_id text NOT NULL,
  platform core_notifications.platform NOT NULL,
  token text NOT NULL,
  app_version text NOT NULL,
  last_seen_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_id)
);

CREATE TABLE core_notifications.delivery_log (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  inbox_message_id uuid REFERENCES core_notifications.inbox_message (id) ON DELETE SET NULL,
  channel core_notifications.channel NOT NULL,
  platform text,
  status text NOT NULL CHECK (status IN ('deferred', 'delivered', 'failed')),
  attempt integer NOT NULL CHECK (attempt >= 0),
  next_retry_at timestamptz,
  provider text,
  provider_message_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX delivery_log_created_idx ON core_notifications.delivery_log (created_at);

CREATE INDEX delivery_log_retry_idx ON core_notifications.delivery_log (next_retry_at) WHERE next_retry_at IS NOT NULL;
