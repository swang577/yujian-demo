CREATE SCHEMA IF NOT EXISTS core_commerce;

CREATE SEQUENCE core_commerce.order_no_seq;

CREATE TABLE core_commerce."order" (
  id uuid PRIMARY KEY,
  order_no text NOT NULL UNIQUE,
  buyer_user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('pending_payment', 'paid', 'fulfilled', 'cancelled', 'refunded', 'partially_refunded')),
  display_status_key text NOT NULL,
  subtotal_fen integer NOT NULL CHECK (subtotal_fen >= 0),
  discount_fen integer NOT NULL CHECK (discount_fen >= 0),
  total_fen integer NOT NULL CHECK (total_fen >= 0),
  payable_fen integer NOT NULL CHECK (payable_fen >= 0),
  currency text NOT NULL DEFAULT 'CNY' CHECK (currency = 'CNY'),
  payee_type text NOT NULL DEFAULT 'platform' CHECK (payee_type = 'platform'),
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  fulfilled_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  idempotency_key text NOT NULL UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX order_buyer_status_idx ON core_commerce."order" (buyer_user_id, status);

CREATE TABLE core_commerce.order_line (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES core_commerce."order" (id),
  line_type text NOT NULL,
  ref_type text,
  ref_id text,
  line_ref_id text,
  member_id uuid,
  hold_ttl_seconds integer NOT NULL CHECK (hold_ttl_seconds > 0),
  title text NOT NULL,
  subtitle text NOT NULL,
  display_status_key text NOT NULL,
  auto_fulfill boolean NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  unit_price_fen integer NOT NULL CHECK (unit_price_fen >= 0),
  line_total_fen integer NOT NULL CHECK (line_total_fen >= 0),
  amount_fen integer NOT NULL CHECK (amount_fen >= 0),
  refunded_fen integer NOT NULL DEFAULT 0 CHECK (refunded_fen >= 0 AND refunded_fen <= amount_fen),
  provider_module_id text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX order_line_order_idx ON core_commerce.order_line (order_id);

CREATE TABLE core_commerce.payment_intent (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES core_commerce."order" (id),
  provider text NOT NULL CHECK (provider IN ('mock', 'wechatpay', 'alipay')),
  status text NOT NULL CHECK (status IN ('requires_action', 'succeeded', 'cancelled')),
  provider_intent_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  amount_fen integer NOT NULL CHECK (amount_fen >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payment_intent_order_idx ON core_commerce.payment_intent (order_id);

CREATE UNIQUE INDEX payment_intent_one_open_idx
  ON core_commerce.payment_intent (order_id)
  WHERE status = 'requires_action';

CREATE TABLE core_commerce.payment_ledger (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES core_commerce."order" (id),
  payment_intent_id uuid NOT NULL REFERENCES core_commerce.payment_intent (id),
  entry_type text NOT NULL CHECK (entry_type IN ('capture', 'refund')),
  amount_fen integer NOT NULL CHECK (amount_fen >= 1),
  provider_transaction_id text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payment_ledger_created_idx ON core_commerce.payment_ledger (created_at);

CREATE TABLE core_commerce.refund (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES core_commerce."order" (id),
  amount_fen integer NOT NULL CHECK (amount_fen >= 1),
  reason_code text NOT NULL,
  reason_text text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  provider_refund_id text,
  out_refund_no text NOT NULL UNIQUE,
  in_flight boolean NOT NULL DEFAULT false,
  claimed_at timestamptz,
  created_by text NOT NULL CHECK (created_by IN ('user', 'admin', 'system')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX refund_order_idx ON core_commerce.refund (order_id);

CREATE TABLE core_commerce.idempotency_record (
  key text PRIMARY KEY,
  request_hash text NOT NULL,
  response_body jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE core_commerce.reconciliation_run (
  id uuid PRIMARY KEY,
  business_date date NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('ok', 'alert')),
  discrepancy_count integer NOT NULL CHECK (discrepancy_count >= 0),
  report_storage_key text,
  compared jsonb NOT NULL DEFAULT '{}'::jsonb,
  diff jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO kernel.feature_flags (key, enabled, description, updated_by)
VALUES ('payments.live', false, 'Live WeChat Pay and Alipay after a counsel opinion', 'system')
ON CONFLICT (key) DO NOTHING;
