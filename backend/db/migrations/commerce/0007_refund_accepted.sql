-- The provider took the refund request but has not moved the money yet. Not a failure: it is asked again until it has.
ALTER TABLE core_commerce.refund ADD COLUMN accepted_at timestamptz;
