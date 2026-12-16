CREATE SCHEMA IF NOT EXISTS mod_gear_search;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE mod_gear_search.index_job (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX index_job_product_idx ON mod_gear_search.index_job (product_id, updated_at DESC);

CREATE INDEX gear_search_pinyin_trgm_idx
  ON mod_gear_catalog.product_search_doc USING gin (pinyin gin_trgm_ops);

CREATE INDEX gear_search_initials_trgm_idx
  ON mod_gear_catalog.product_search_doc USING gin (pinyin_initials gin_trgm_ops);

CREATE INDEX gear_search_name_zh_trgm_idx
  ON mod_gear_catalog.product USING gin (name_zh gin_trgm_ops);

CREATE INDEX gear_search_brand_name_zh_trgm_idx
  ON mod_gear_catalog.brand USING gin (name_zh gin_trgm_ops);
