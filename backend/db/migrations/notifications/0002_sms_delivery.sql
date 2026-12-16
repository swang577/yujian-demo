ALTER TABLE core_notifications.delivery_log
  ADD COLUMN subject text,
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN sms_params jsonb;

CREATE INDEX delivery_log_subject_idx ON core_notifications.delivery_log (subject) WHERE next_retry_at IS NOT NULL;

-- Read before every SMS to apply the 24 hour caps.
CREATE INDEX delivery_log_sms_sent_idx ON core_notifications.delivery_log (created_at)
  WHERE channel = 'sms' AND status = 'delivered';
