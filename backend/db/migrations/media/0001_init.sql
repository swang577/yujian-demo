CREATE SCHEMA IF NOT EXISTS core_media;

CREATE TYPE core_media.purpose AS ENUM ('avatar', 'post', 'gear', 'venue', 'id_document');

CREATE TYPE core_media.status AS ENUM (
  'pending',
  'processing',
  'moderating',
  'review',
  'usable',
  'rejected',
  'deleted'
);

CREATE TYPE core_media.variant AS ENUM ('original', 'thumb', 'medium', 'jpeg');

CREATE TABLE core_media.asset (
  id uuid PRIMARY KEY,
  owner_type text NOT NULL CHECK (char_length(owner_type) BETWEEN 1 AND 40),
  owner_id uuid NOT NULL,
  purpose core_media.purpose NOT NULL,
  status core_media.status NOT NULL DEFAULT 'pending',
  content_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size >= 0 AND byte_size <= 10485760),
  storage_key text NOT NULL,
  storage_prefix text NOT NULL CHECK (storage_prefix IN ('public/', 'restricted/')),
  checksum_sha256 text,
  width integer,
  height integer,
  moderation_result jsonb,
  purge_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX asset_storage_key_idx ON core_media.asset (storage_key);

CREATE INDEX asset_owner_idx ON core_media.asset (owner_type, owner_id);

CREATE INDEX asset_status_purge_idx ON core_media.asset (status, purge_at);

CREATE TABLE core_media.asset_variant (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES core_media.asset (id) ON DELETE CASCADE,
  variant core_media.variant NOT NULL,
  storage_key text NOT NULL,
  width integer,
  height integer,
  byte_size integer NOT NULL CHECK (byte_size >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, variant)
);

CREATE UNIQUE INDEX asset_variant_storage_key_idx ON core_media.asset_variant (storage_key);

CREATE TABLE core_media.upload_intent (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL UNIQUE REFERENCES core_media.asset (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  presign_etag text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX upload_intent_expires_idx ON core_media.upload_intent (expires_at);
