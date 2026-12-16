CREATE SCHEMA IF NOT EXISTS mod_gear_catalog;

CREATE TYPE mod_gear_catalog.review_status AS ENUM ('draft', 'in_review', 'published');

CREATE TYPE mod_gear_catalog.product_status AS ENUM ('draft', 'in_review', 'published', 'archived');

CREATE TYPE mod_gear_catalog.handedness AS ENUM ('left', 'right', 'ambidextrous', 'na');

CREATE TYPE mod_gear_catalog.spec_source AS ENUM (
  'brand_sheet',
  'lab_test',
  'expert',
  'user_report',
  'ai_extracted',
  'seed_default'
);

CREATE TYPE mod_gear_catalog.variant_status AS ENUM ('active', 'archived');

CREATE TABLE mod_gear_catalog.brand (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name_zh text NOT NULL,
  name_en text NOT NULL,
  country text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX brand_slug_idx ON mod_gear_catalog.brand (slug);

CREATE TABLE mod_gear_catalog.category (
  id uuid PRIMARY KEY,
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  code text NOT NULL,
  name_zh text NOT NULL,
  name_en text NOT NULL,
  family text,
  sort_order int NOT NULL DEFAULT 0,
  UNIQUE (sport_id, code)
);

CREATE INDEX category_sport_family_idx ON mod_gear_catalog.category (sport_id, family);

CREATE TABLE mod_gear_catalog.category_spec_schema (
  id uuid PRIMARY KEY,
  category_id uuid NOT NULL REFERENCES mod_gear_catalog.category (id),
  version int NOT NULL CHECK (version > 0),
  json_schema jsonb NOT NULL,
  ui_schema jsonb,
  review_status mod_gear_catalog.review_status NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, version)
);

CREATE INDEX category_spec_schema_published_idx
  ON mod_gear_catalog.category_spec_schema (category_id, version DESC)
  WHERE review_status = 'published';

CREATE OR REPLACE FUNCTION mod_gear_catalog.forbid_published_schema_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'schema version is immutable' USING ERRCODE = '42501';
  END IF;
  IF OLD.review_status = 'published' AND (
    NEW.json_schema IS DISTINCT FROM OLD.json_schema
    OR NEW.ui_schema IS DISTINCT FROM OLD.ui_schema
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.review_status IS DISTINCT FROM OLD.review_status
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
  ) THEN
    RAISE EXCEPTION 'schema version is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER category_spec_schema_immutable
  BEFORE UPDATE OR DELETE ON mod_gear_catalog.category_spec_schema
  FOR EACH ROW EXECUTE FUNCTION mod_gear_catalog.forbid_published_schema_change();

CREATE TABLE mod_gear_catalog.product (
  id uuid PRIMARY KEY,
  sport_id text NOT NULL REFERENCES core_sports.sports (id),
  category_id uuid NOT NULL REFERENCES mod_gear_catalog.category (id),
  brand_id uuid NOT NULL REFERENCES mod_gear_catalog.brand (id),
  slug text NOT NULL UNIQUE,
  name_zh text NOT NULL,
  name_en text NOT NULL,
  summary_zh text NOT NULL DEFAULT '',
  summary_en text NOT NULL DEFAULT '',
  status mod_gear_catalog.product_status NOT NULL DEFAULT 'draft',
  default_variant_id uuid,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_published_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL)
);

CREATE INDEX product_sport_category_status_idx
  ON mod_gear_catalog.product (sport_id, category_id, status);

CREATE TABLE mod_gear_catalog.product_variant (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES mod_gear_catalog.product (id) ON DELETE CASCADE,
  sku text NOT NULL UNIQUE,
  size_label text,
  handedness mod_gear_catalog.handedness NOT NULL DEFAULT 'na',
  msrp_fen int NOT NULL CHECK (msrp_fen >= 0),
  barcode text,
  status mod_gear_catalog.variant_status NOT NULL DEFAULT 'active'
);

CREATE INDEX product_variant_product_idx ON mod_gear_catalog.product_variant (product_id);

ALTER TABLE mod_gear_catalog.product
  ADD CONSTRAINT product_default_variant_fk
  FOREIGN KEY (default_variant_id) REFERENCES mod_gear_catalog.product_variant (id);

CREATE TABLE mod_gear_catalog.product_spec_value (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES mod_gear_catalog.product (id) ON DELETE CASCADE,
  schema_version int NOT NULL,
  field_key text NOT NULL,
  value_json jsonb NOT NULL,
  display_zh text,
  source mod_gear_catalog.spec_source NOT NULL,
  review_status mod_gear_catalog.review_status NOT NULL DEFAULT 'draft',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, field_key, schema_version)
);

CREATE INDEX product_spec_value_review_idx ON mod_gear_catalog.product_spec_value (review_status);

CREATE TABLE mod_gear_catalog.product_media (
  product_id uuid NOT NULL REFERENCES mod_gear_catalog.product (id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, asset_id)
);

CREATE TABLE mod_gear_catalog.product_search_doc (
  product_id uuid PRIMARY KEY REFERENCES mod_gear_catalog.product (id) ON DELETE CASCADE,
  search_vector tsvector NOT NULL,
  pinyin text NOT NULL DEFAULT '',
  pinyin_initials text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX product_search_doc_vector_idx ON mod_gear_catalog.product_search_doc USING gin (search_vector);

CREATE OR REPLACE FUNCTION mod_gear_catalog.latin_index(input text) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(lower(regexp_replace(coalesce(input, ''), '[^A-Za-z0-9]+', '', 'g')), '');
$$;

CREATE OR REPLACE FUNCTION mod_gear_catalog.latin_initials(input text) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce((
    SELECT string_agg(substr(word, 1, 1), '' ORDER BY ord)
    FROM regexp_split_to_table(lower(coalesce(input, '')), '[^a-z0-9]+') WITH ORDINALITY AS parts(word, ord)
    WHERE word <> ''
  ), '');
$$;

CREATE OR REPLACE FUNCTION mod_gear_catalog.refresh_search_doc(p_product_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  doc text;
BEGIN
  SELECT concat_ws(
    ' ',
    pr.slug,
    pr.name_zh,
    pr.name_en,
    pr.summary_zh,
    pr.summary_en,
    b.slug,
    b.name_zh,
    b.name_en,
    c.code,
    c.name_zh,
    c.name_en
  )
  INTO doc
  FROM mod_gear_catalog.product pr
  JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
  JOIN mod_gear_catalog.category c ON c.id = pr.category_id
  WHERE pr.id = p_product_id AND pr.status = 'published';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  INSERT INTO mod_gear_catalog.product_search_doc (product_id, search_vector, pinyin, pinyin_initials, updated_at)
  VALUES (
    p_product_id,
    to_tsvector('simple', coalesce(doc, '')),
    mod_gear_catalog.latin_index(doc),
    mod_gear_catalog.latin_initials(doc),
    now()
  )
  ON CONFLICT (product_id) DO UPDATE
  SET search_vector = EXCLUDED.search_vector,
      pinyin = EXCLUDED.pinyin,
      pinyin_initials = EXCLUDED.pinyin_initials,
      updated_at = now();
END;
$$;
