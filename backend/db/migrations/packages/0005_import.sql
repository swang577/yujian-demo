-- Opening balances carried over from a venue's old records. They have no order.
ALTER TABLE mod_packages.member_package
  ALTER COLUMN order_id DROP NOT NULL,
  ADD COLUMN import_key char(64),
  ADD CONSTRAINT member_package_origin_chk CHECK (order_id IS NOT NULL OR import_key IS NOT NULL);

CREATE UNIQUE INDEX member_package_import_uq ON mod_packages.member_package (tenant_id, import_key) WHERE import_key IS NOT NULL;
