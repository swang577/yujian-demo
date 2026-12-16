-- An event whose delivery kept failing is tried again later instead of being dropped.
ALTER TABLE kernel.event_outbox
  ADD COLUMN retries integer NOT NULL DEFAULT 0,
  ADD COLUMN retry_at timestamptz;
CREATE INDEX event_outbox_retry_idx ON kernel.event_outbox (retry_at) WHERE status = 'failed';
