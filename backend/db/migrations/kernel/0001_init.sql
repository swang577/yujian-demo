CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS kernel;

CREATE TABLE IF NOT EXISTS kernel.schema_migrations (
  module_id text NOT NULL,
  filename text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (module_id, filename)
);

CREATE TYPE kernel.event_outbox_status AS ENUM ('pending', 'published', 'failed');

CREATE TABLE kernel.event_outbox (
  id uuid PRIMARY KEY,
  event_name text NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  status kernel.event_outbox_status NOT NULL DEFAULT 'pending'
);

CREATE INDEX event_outbox_pending_idx ON kernel.event_outbox (status, occurred_at) WHERE status = 'pending';

CREATE INDEX event_outbox_published_idx ON kernel.event_outbox (published_at) WHERE status = 'published';

CREATE TABLE kernel.processed_events (
  consumer_module text NOT NULL,
  event_id uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer_module, event_id)
);

CREATE INDEX processed_events_processed_at_idx ON kernel.processed_events (processed_at);

CREATE TABLE kernel.audit_log (
  id bigserial PRIMARY KEY,
  actor_type text NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  ip_hash char(64) NOT NULL,
  request_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_created_at_idx ON kernel.audit_log (created_at DESC);

CREATE INDEX audit_log_actor_created_idx ON kernel.audit_log (actor_id, created_at DESC);
