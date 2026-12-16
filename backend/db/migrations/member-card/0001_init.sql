CREATE SCHEMA IF NOT EXISTS mod_member_card;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_member_card_rls') THEN
    CREATE ROLE mod_member_card_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_member_card_rls TO CURRENT_USER;

CREATE TYPE mod_member_card.entry_type AS ENUM ('topup', 'adjustment', 'charge', 'refund', 'settlement');

CREATE TABLE mod_member_card.account (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  balance_fen bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT account_balance_chk CHECK (balance_fen >= 0)
);

CREATE TABLE mod_member_card.ledger (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  entry_type mod_member_card.entry_type NOT NULL,
  amount_fen bigint NOT NULL,
  balance_after_fen bigint NOT NULL,
  ref_type text,
  ref_id uuid,
  reason text,
  actor_membership_id uuid,
  idempotency_key text,
  request_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_amount_chk CHECK (amount_fen <> 0),
  CONSTRAINT ledger_balance_chk CHECK (balance_after_fen >= 0),
  CONSTRAINT ledger_shape_chk CHECK (
    (entry_type = 'topup' AND amount_fen > 0 AND actor_membership_id IS NOT NULL)
    OR (entry_type = 'adjustment' AND actor_membership_id IS NOT NULL AND char_length(coalesce(reason, '')) > 0)
    OR (entry_type = 'charge' AND amount_fen < 0 AND ref_id IS NOT NULL)
    OR (entry_type = 'refund' AND amount_fen > 0 AND ref_id IS NOT NULL)
    OR (entry_type = 'settlement' AND ref_id IS NOT NULL)
  )
);

-- A card whose owner deleted the app account. The balance stays owed until staff pay it out.
CREATE TABLE mod_member_card.closed_account (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  display_name text,
  phone_masked text,
  balance_at_closure_fen bigint NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX ledger_account_idx ON mod_member_card.ledger (tenant_id, user_id, seq);
CREATE UNIQUE INDEX ledger_idempotency_uq ON mod_member_card.ledger (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX ledger_charge_uq ON mod_member_card.ledger (ref_type, ref_id) WHERE entry_type = 'charge';
CREATE UNIQUE INDEX ledger_refund_uq ON mod_member_card.ledger (ref_type, ref_id) WHERE entry_type = 'refund';

CREATE FUNCTION mod_member_card.ledger_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'member card ledger is append-only';
END $$;

CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON mod_member_card.ledger
  FOR EACH ROW EXECUTE FUNCTION mod_member_card.ledger_is_append_only();

ALTER TABLE mod_member_card.account ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_member_card.ledger ENABLE ROW LEVEL SECURITY;

ALTER TABLE mod_member_card.closed_account ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_member_card.closed_account
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_member_card.account
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_member_card.ledger
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_member_card TO mod_member_card_rls;
GRANT SELECT, INSERT, UPDATE ON mod_member_card.account TO mod_member_card_rls;
GRANT SELECT, INSERT ON mod_member_card.ledger TO mod_member_card_rls;
GRANT SELECT, INSERT ON mod_member_card.closed_account TO mod_member_card_rls;
GRANT USAGE ON SCHEMA kernel TO mod_member_card_rls;
GRANT INSERT ON kernel.event_outbox TO mod_member_card_rls;
GRANT INSERT ON kernel.audit_log TO mod_member_card_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_member_card_rls;
