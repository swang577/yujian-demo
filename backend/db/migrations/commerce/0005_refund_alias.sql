-- A later key that was answered with an already pending refund stays bound to it, so its retry never pays again.
CREATE TABLE core_commerce.refund_request_alias (
  request_key text PRIMARY KEY,
  refund_id uuid NOT NULL REFERENCES core_commerce.refund (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
