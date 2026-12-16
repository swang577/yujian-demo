-- A caller's own identity for one refund. A repeat resumes that refund and never starts a second one.
ALTER TABLE core_commerce.refund ADD COLUMN request_key text;
CREATE UNIQUE INDEX refund_request_key_uq ON core_commerce.refund (request_key);
CREATE INDEX refund_pending_idx ON core_commerce.refund (created_at) WHERE status = 'pending';
