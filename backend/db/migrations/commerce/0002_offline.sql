ALTER TABLE core_commerce."order" ALTER COLUMN buyer_user_id DROP NOT NULL;

ALTER TABLE core_commerce."order"
  ADD COLUMN payment_method text,
  ADD COLUMN offline_channel text;

ALTER TABLE core_commerce."order"
  ADD CONSTRAINT order_offline_payment_chk CHECK (
    (payment_method IS NULL AND offline_channel IS NULL)
    OR (
      payment_method = 'offline'
      AND offline_channel IN ('cash', 'venue_pos', 'external_wechat')
    )
  );
