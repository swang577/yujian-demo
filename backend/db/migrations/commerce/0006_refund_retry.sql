-- Automatic retry of refunds the provider did not finish, and which order lines each refund is for.
ALTER TABLE core_commerce.refund
  ADD COLUMN allocations jsonb,
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_attempt_at timestamptz,
  ADD COLUMN next_attempt_at timestamptz,
  ADD COLUMN last_error text,
  ADD COLUMN alerted_at timestamptz;
-- When the provider was last asked whether an unconfirmed payment was in fact paid.
ALTER TABLE core_commerce.payment_intent ADD COLUMN checked_at timestamptz;
CREATE INDEX payment_intent_open_idx ON core_commerce.payment_intent (checked_at) WHERE status = 'requires_action';
