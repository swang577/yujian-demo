CREATE SCHEMA IF NOT EXISTS mod_gear_ratings;

CREATE TABLE mod_gear_ratings.dimension_set (
  id uuid PRIMARY KEY,
  sport_id text NOT NULL,
  family text NOT NULL,
  labels_json jsonb NOT NULL,
  label_keys text[] NOT NULL,
  UNIQUE (sport_id, family),
  CONSTRAINT dimension_set_labels_aligned CHECK (
    jsonb_typeof(labels_json) = 'array'
    AND jsonb_array_length(labels_json) = cardinality(label_keys)
    AND cardinality(label_keys) > 0
  )
);

CREATE TABLE mod_gear_ratings.product_rating (
  product_id uuid PRIMARY KEY,
  dimension_set_id uuid NOT NULL REFERENCES mod_gear_ratings.dimension_set (id),
  review_status text NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'in_review', 'published')),
  published_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_rating_published_timestamp CHECK (review_status <> 'published' OR published_at IS NOT NULL)
);

CREATE TABLE mod_gear_ratings.product_rating_score (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES mod_gear_ratings.product_rating (product_id) ON DELETE CASCADE,
  label_key text NOT NULL,
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  source text NOT NULL CHECK (source IN (
    'brand_sheet',
    'lab_test',
    'expert',
    'user_report',
    'ai_extracted',
    'seed_default',
    'aggregated_lab',
    'editorial'
  )),
  note_zh text,
  review_status text NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'in_review', 'published')),
  UNIQUE (product_id, label_key)
);

CREATE INDEX product_rating_score_product_idx ON mod_gear_ratings.product_rating_score (product_id);

INSERT INTO mod_gear_ratings.dimension_set (id, sport_id, family, labels_json, label_keys) VALUES
  (
    '6f8c0a10-1111-4111-8111-000000000001',
    'fencing',
    'cloth',
    '["防护","灵活","透气","轻量","合身","耐用"]'::jsonb,
    ARRAY['protection', 'flex', 'breathability', 'lightness', 'fit', 'durability']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000002',
    'fencing',
    'mask',
    '["防护","视野","透气","轻量","佩戴","耐用"]'::jsonb,
    ARRAY['protection', 'vision', 'breathability', 'lightness', 'wear', 'durability']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000003',
    'fencing',
    'weapon',
    '["手感","平衡","弹性","耐用","易维护","性价比"]'::jsonb,
    ARRAY['feel', 'balance', 'elasticity', 'durability', 'maintenance', 'value']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000004',
    'fencing',
    'shoe',
    '["抓地","稳定","缓震","轻量","包裹","耐用"]'::jsonb,
    ARRAY['grip', 'stability', 'cushion', 'lightness', 'wrap', 'durability']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000005',
    'fencing',
    'acc',
    '["可靠","耐用","易用","轻量","兼容","性价比"]'::jsonb,
    ARRAY['reliability', 'durability', 'ease', 'lightness', 'compatibility', 'value']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000006',
    'badminton',
    'racket',
    '["进攻","速度","控制","容错","耐用","性价比"]'::jsonb,
    ARRAY['attack', 'speed', 'control', 'forgiveness', 'durability', 'value']
  ),
  (
    '6f8c0a10-1111-4111-8111-000000000007',
    'badminton',
    'string',
    '["弹性","控球","耐打","音色"]'::jsonb,
    ARRAY['elasticity', 'control', 'durability', 'tone']
  );
