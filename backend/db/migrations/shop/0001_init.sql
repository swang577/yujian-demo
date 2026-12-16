-- B9 shop. The platform is the only seller: owner_tenant_id is null on every row today and is where club stock will hang.
CREATE SCHEMA IF NOT EXISTS mod_shop;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_shop_buyer_rls') THEN
    CREATE ROLE mod_shop_buyer_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_shop_public_rls') THEN
    CREATE ROLE mod_shop_public_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT mod_shop_buyer_rls TO CURRENT_USER;
GRANT mod_shop_public_rls TO CURRENT_USER;

CREATE TABLE mod_shop.settings (
  id boolean PRIMARY KEY DEFAULT true,
  shipping_fee_fen integer NOT NULL,
  free_shipping_threshold_fen integer NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_single_chk CHECK (id),
  CONSTRAINT settings_amounts_chk CHECK (shipping_fee_fen >= 0 AND free_shipping_threshold_fen >= 0)
);
INSERT INTO mod_shop.settings (shipping_fee_fen, free_shipping_threshold_fen) VALUES (1200, 29900);

CREATE TABLE mod_shop.location (
  id uuid PRIMARY KEY,
  owner_tenant_id uuid,
  kind text NOT NULL,
  name text NOT NULL,
  tenant_location_id uuid,
  contact_name text NOT NULL,
  contact_phone text NOT NULL,
  province text NOT NULL,
  city text NOT NULL,
  district text NOT NULL,
  address_line text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_kind_chk CHECK (kind IN ('warehouse', 'pickup')),
  CONSTRAINT location_pickup_chk CHECK ((kind = 'pickup') = (tenant_location_id IS NOT NULL))
);

CREATE TABLE mod_shop.listing (
  id uuid PRIMARY KEY,
  owner_tenant_id uuid,
  variant_id uuid NOT NULL REFERENCES mod_gear_catalog.product_variant (id),
  product_id uuid NOT NULL REFERENCES mod_gear_catalog.product (id),
  price_fen integer NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_price_chk CHECK (price_fen BETWEEN 1 AND 100000000),
  CONSTRAINT listing_status_chk CHECK (status IN ('draft', 'published', 'unpublished'))
);
CREATE UNIQUE INDEX listing_platform_variant_uq ON mod_shop.listing (variant_id) WHERE owner_tenant_id IS NULL;
CREATE UNIQUE INDEX listing_club_variant_uq ON mod_shop.listing (owner_tenant_id, variant_id) WHERE owner_tenant_id IS NOT NULL;
CREATE INDEX listing_status_idx ON mod_shop.listing (status, created_at DESC, id DESC);
CREATE INDEX listing_product_idx ON mod_shop.listing (product_id);

CREATE TABLE mod_shop.stock_level (
  location_id uuid NOT NULL REFERENCES mod_shop.location (id),
  variant_id uuid NOT NULL REFERENCES mod_gear_catalog.product_variant (id),
  on_hand integer NOT NULL DEFAULT 0,
  reserved integer NOT NULL DEFAULT 0,
  PRIMARY KEY (location_id, variant_id),
  CONSTRAINT stock_level_chk CHECK (reserved >= 0 AND on_hand >= reserved)
);

CREATE TABLE mod_shop.stock_movement (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES mod_shop.location (id),
  variant_id uuid NOT NULL,
  kind text NOT NULL,
  on_hand_delta integer NOT NULL,
  reserved_delta integer NOT NULL,
  ref_type text,
  ref_id uuid,
  actor_id uuid,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_movement_kind_chk CHECK (
    kind IN ('receipt', 'adjustment', 'transfer_out', 'transfer_in', 'reserve', 'release', 'fulfil', 'return_restock')
  )
);
CREATE INDEX stock_movement_stock_idx ON mod_shop.stock_movement (location_id, variant_id, id DESC);

CREATE OR REPLACE FUNCTION mod_shop.forbid_movement_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'stock movements are append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER stock_movement_append_only
  BEFORE UPDATE OR DELETE ON mod_shop.stock_movement
  FOR EACH ROW EXECUTE FUNCTION mod_shop.forbid_movement_change();

-- The address itself lives encrypted in core_consent.encrypted_fields.
CREATE TABLE mod_shop.address (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  encrypted_field_id uuid NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX address_user_idx ON mod_shop.address (user_id, created_at);
CREATE UNIQUE INDEX address_default_uq ON mod_shop.address (user_id) WHERE is_default;

CREATE TABLE mod_shop.cart_item (
  user_id uuid NOT NULL,
  listing_id uuid NOT NULL REFERENCES mod_shop.listing (id),
  quantity integer NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, listing_id),
  CONSTRAINT cart_quantity_chk CHECK (quantity BETWEEN 1 AND 10)
);

-- The shipping fee one checkout was quoted, read back by the shipping line when it is priced.
CREATE TABLE mod_shop.checkout_quote (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  shipping_fee_fen integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One fulfilment. An exchange opens a second one on the same commerce order.
CREATE TABLE mod_shop.shop_order (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES core_commerce."order" (id),
  kind text NOT NULL DEFAULT 'sale',
  method text NOT NULL,
  status text NOT NULL,
  location_id uuid NOT NULL REFERENCES mod_shop.location (id),
  address_field_id uuid,
  goods_fen integer NOT NULL,
  shipping_fee_fen integer NOT NULL,
  carrier text,
  tracking_no text,
  pickup_code text,
  cancel_refunds jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  shipped_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT shop_order_kind_chk CHECK (kind IN ('sale', 'exchange')),
  CONSTRAINT shop_order_method_chk CHECK (method IN ('shipping', 'pickup')),
  CONSTRAINT shop_order_status_chk CHECK (
    status IN ('awaiting_payment', 'paid', 'picking', 'shipped', 'delivered', 'ready_for_pickup', 'collected', 'cancelling', 'cancelled')
  )
);
CREATE UNIQUE INDEX shop_order_sale_uq ON mod_shop.shop_order (order_id) WHERE kind = 'sale';
CREATE INDEX shop_order_user_idx ON mod_shop.shop_order (user_id, created_at DESC);
CREATE INDEX shop_order_status_idx ON mod_shop.shop_order (status, created_at);

-- Each item is also its stock reservation.
CREATE TABLE mod_shop.shop_order_item (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  shop_order_id uuid NOT NULL REFERENCES mod_shop.shop_order (id),
  listing_id uuid NOT NULL REFERENCES mod_shop.listing (id),
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  title text NOT NULL,
  subtitle text NOT NULL DEFAULT '',
  quantity integer NOT NULL,
  unit_price_fen integer NOT NULL,
  -- ref_id of the commerce line that paid for this item: every refund goes there.
  line_ref text NOT NULL,
  stock_state text NOT NULL,
  CONSTRAINT shop_item_quantity_chk CHECK (quantity > 0),
  CONSTRAINT shop_item_stock_chk CHECK (stock_state IN ('reserved', 'released', 'fulfilled'))
);
CREATE INDEX shop_order_item_order_idx ON mod_shop.shop_order_item (shop_order_id);

CREATE TABLE mod_shop.return_request (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  shop_order_id uuid NOT NULL REFERENCES mod_shop.shop_order (id),
  order_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  reason text NOT NULL DEFAULT '',
  reject_reason text,
  replacement_order_id uuid REFERENCES mod_shop.shop_order (id),
  -- Staff found the platform at fault (defective or wrong item): the outbound shipping fee goes back too.
  platform_fault boolean NOT NULL DEFAULT false,
  -- Fixed when the decision is made, so every retry of the refund sends the same amount.
  shipping_refund_fen integer NOT NULL DEFAULT 0 CHECK (shipping_refund_fen >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz,
  decided_at timestamptz,
  CONSTRAINT return_kind_chk CHECK (kind IN ('return', 'exchange')),
  CONSTRAINT return_status_chk CHECK (
    status IN ('requested', 'received', 'refunding', 'refunded', 'exchanged', 'rejected', 'cancelled')
  )
);
CREATE INDEX return_request_order_idx ON mod_shop.return_request (shop_order_id);
CREATE INDEX return_request_status_idx ON mod_shop.return_request (status, created_at);

CREATE TABLE mod_shop.return_item (
  return_id uuid NOT NULL REFERENCES mod_shop.return_request (id),
  user_id uuid NOT NULL,
  item_id uuid NOT NULL REFERENCES mod_shop.shop_order_item (id),
  quantity integer NOT NULL,
  exchange_listing_id uuid REFERENCES mod_shop.listing (id),
  PRIMARY KEY (return_id, item_id),
  CONSTRAINT return_item_quantity_chk CHECK (quantity > 0)
);

CREATE TABLE mod_shop.idempotency (
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);

ALTER TABLE mod_shop.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.location ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.listing ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.stock_level ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.stock_movement ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.address ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.cart_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.checkout_quote ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.shop_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.shop_order_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.return_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.return_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE mod_shop.idempotency ENABLE ROW LEVEL SECURITY;

CREATE POLICY public_read ON mod_shop.settings FOR SELECT TO mod_shop_public_rls, mod_shop_buyer_rls USING (true);
CREATE POLICY public_read ON mod_shop.listing FOR SELECT TO mod_shop_public_rls, mod_shop_buyer_rls USING (status = 'published');
CREATE POLICY public_read ON mod_shop.location FOR SELECT TO mod_shop_public_rls, mod_shop_buyer_rls USING (active);
CREATE POLICY public_read ON mod_shop.stock_level FOR SELECT TO mod_shop_public_rls, mod_shop_buyer_rls USING (true);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['address', 'cart_item', 'shop_order', 'shop_order_item', 'return_request', 'return_item'] LOOP
    EXECUTE format(
      'CREATE POLICY buyer_isolation ON mod_shop.%I TO mod_shop_buyer_rls
         USING (user_id = current_setting(''app.user_id'', true)::uuid)
         WITH CHECK (user_id = current_setting(''app.user_id'', true)::uuid)', name);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA mod_shop TO mod_shop_public_rls, mod_shop_buyer_rls;
GRANT SELECT ON mod_shop.settings, mod_shop.listing, mod_shop.location, mod_shop.stock_level
  TO mod_shop_public_rls, mod_shop_buyer_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON mod_shop.address, mod_shop.cart_item TO mod_shop_buyer_rls;
GRANT SELECT ON mod_shop.shop_order, mod_shop.shop_order_item, mod_shop.return_request, mod_shop.return_item
  TO mod_shop_buyer_rls;
GRANT USAGE ON SCHEMA mod_gear_catalog TO mod_shop_public_rls, mod_shop_buyer_rls;
GRANT SELECT ON mod_gear_catalog.product, mod_gear_catalog.product_variant, mod_gear_catalog.brand,
  mod_gear_catalog.category, mod_gear_catalog.product_media TO mod_shop_public_rls, mod_shop_buyer_rls;
