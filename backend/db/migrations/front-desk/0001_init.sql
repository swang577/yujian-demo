CREATE SCHEMA IF NOT EXISTS mod_front_desk;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_front_desk_rls') THEN
    CREATE ROLE mod_front_desk_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_front_desk_rls TO CURRENT_USER;

CREATE TABLE mod_front_desk.guest_customer (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  display_name text NOT NULL,
  phone_hash char(64) NOT NULL,
  phone_last4 char(4) NOT NULL,
  linked_user_id uuid,
  link_confirmed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guest_customer_name_chk CHECK (char_length(display_name) > 0),
  CONSTRAINT guest_customer_last4_chk CHECK (phone_last4 ~ '^[0-9]{4}$'),
  CONSTRAINT guest_customer_link_chk CHECK (
    (linked_user_id IS NULL AND link_confirmed_at IS NULL)
    OR (linked_user_id IS NOT NULL AND link_confirmed_at IS NOT NULL)
  ),
  UNIQUE (tenant_id, phone_hash)
);

CREATE TABLE mod_front_desk.guest_link_offer (
  id uuid PRIMARY KEY,
  guest_customer_id uuid NOT NULL REFERENCES mod_front_desk.guest_customer (id),
  user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
  offered_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CONSTRAINT guest_link_offer_response_chk CHECK (
    (status = 'pending' AND responded_at IS NULL)
    OR (status <> 'pending' AND responded_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX guest_link_offer_open_idx
  ON mod_front_desk.guest_link_offer (guest_customer_id)
  WHERE status = 'pending';

CREATE INDEX guest_link_offer_user_idx ON mod_front_desk.guest_link_offer (user_id, status);

CREATE TABLE mod_front_desk.front_desk_order_link (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL UNIQUE,
  guest_customer_id uuid REFERENCES mod_front_desk.guest_customer (id),
  buyer_user_id uuid,
  source text NOT NULL CHECK (source = 'front_desk'),
  created_by_membership_id uuid NOT NULL,
  booking_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT front_desk_order_link_customer_chk CHECK (guest_customer_id IS NOT NULL OR buyer_user_id IS NOT NULL)
);

CREATE INDEX front_desk_order_link_order_idx ON mod_front_desk.front_desk_order_link (order_id);

CREATE TABLE mod_front_desk.offline_payment_approval (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  amount_fen integer NOT NULL CHECK (amount_fen >= 1),
  created_by_membership_id uuid NOT NULL,
  created_by_role text NOT NULL CHECK (created_by_role IN ('manager', 'owner')),
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX offline_payment_approval_order_idx ON mod_front_desk.offline_payment_approval (order_id);

ALTER TABLE mod_front_desk.guest_customer ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_front_desk.guest_link_offer ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_front_desk.front_desk_order_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_front_desk.offline_payment_approval ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON mod_front_desk.guest_customer
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_front_desk.guest_link_offer
  USING (
    EXISTS (
      SELECT 1 FROM mod_front_desk.guest_customer AS guest
      WHERE guest.id = guest_link_offer.guest_customer_id
        AND guest.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM mod_front_desk.guest_customer AS guest
      WHERE guest.id = guest_link_offer.guest_customer_id
        AND guest.tenant_id = current_setting('app.tenant_id', true)::uuid
    )
  );

CREATE POLICY tenant_isolation ON mod_front_desk.front_desk_order_link
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation ON mod_front_desk.offline_payment_approval
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT USAGE ON SCHEMA mod_front_desk TO mod_front_desk_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mod_front_desk TO mod_front_desk_rls;
GRANT USAGE ON SCHEMA kernel TO mod_front_desk_rls;
GRANT INSERT ON kernel.event_outbox TO mod_front_desk_rls;
GRANT INSERT ON kernel.audit_log TO mod_front_desk_rls;
GRANT USAGE, SELECT ON SEQUENCE kernel.audit_log_id_seq TO mod_front_desk_rls;
