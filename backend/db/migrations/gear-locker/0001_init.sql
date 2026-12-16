CREATE SCHEMA IF NOT EXISTS mod_gear_locker;

CREATE TABLE mod_gear_locker.locker_item (
  id uuid PRIMARY KEY,
  household_id uuid NOT NULL REFERENCES core_profiles.households (id),
  member_id uuid NOT NULL REFERENCES core_profiles.members (id),
  product_id uuid,
  variant_id uuid,
  external_label text,
  sport_id text,
  size_label text NOT NULL DEFAULT '',
  since_date date NOT NULL,
  usage_hours numeric(10, 1) NOT NULL DEFAULT 0,
  health_percent smallint NOT NULL,
  notes text,
  source text NOT NULL,
  order_id uuid,
  order_line_id uuid,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locker_item_product_or_label CHECK (
    (product_id IS NOT NULL AND external_label IS NULL)
    OR (product_id IS NULL AND external_label IS NOT NULL AND length(btrim(external_label)) > 0)
  ),
  CONSTRAINT locker_item_health CHECK (health_percent BETWEEN 0 AND 100),
  CONSTRAINT locker_item_usage CHECK (usage_hours >= 0),
  CONSTRAINT locker_item_source CHECK (source IN ('manual', 'order', 'import')),
  CONSTRAINT locker_item_status CHECK (status IN ('active', 'archived')),
  CONSTRAINT locker_item_variant_needs_product CHECK (variant_id IS NULL OR product_id IS NOT NULL)
);

CREATE INDEX locker_item_member_status_idx ON mod_gear_locker.locker_item (member_id, status);

CREATE UNIQUE INDEX locker_item_order_line_uidx
  ON mod_gear_locker.locker_item (order_line_id)
  WHERE order_line_id IS NOT NULL;

CREATE OR REPLACE FUNCTION mod_gear_locker.archive_for_member() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'archived' AND OLD.status IS DISTINCT FROM 'archived' THEN
    UPDATE mod_gear_locker.locker_item
    SET status = 'archived', updated_at = now()
    WHERE member_id = NEW.id AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER locker_archive_member
  AFTER UPDATE OF status ON core_profiles.members
  FOR EACH ROW EXECUTE FUNCTION mod_gear_locker.archive_for_member();
