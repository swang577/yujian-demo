CREATE SCHEMA IF NOT EXISTS mod_ai_advisor;

CREATE TABLE mod_ai_advisor.session (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  active_member_id uuid,
  sport_id text,
  mode text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz,
  CONSTRAINT session_mode_chk CHECK (mode IN ('standard', 'guardian_minor'))
);

CREATE INDEX session_account_idx ON mod_ai_advisor.session (account_id);
CREATE INDEX session_member_idx ON mod_ai_advisor.session (active_member_id);

CREATE TABLE mod_ai_advisor.message (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES mod_ai_advisor.session (id),
  role text NOT NULL,
  content text NOT NULL,
  citations jsonb,
  tool_calls jsonb,
  moderation jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT message_role_chk CHECK (role IN ('user', 'assistant', 'system'))
);

CREATE INDEX message_session_created_idx ON mod_ai_advisor.message (session_id, created_at, id);

CREATE TABLE mod_ai_advisor.embedding (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL,
  chunk_index int NOT NULL,
  chunk_text text NOT NULL,
  embedding vector(1024) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT embedding_chunk_uq UNIQUE (product_id, chunk_index),
  CONSTRAINT embedding_chunk_idx_chk CHECK (chunk_index >= 0)
);

CREATE INDEX embedding_product_idx ON mod_ai_advisor.embedding (product_id);

CREATE INDEX ON mod_ai_advisor.embedding USING hnsw (embedding vector_cosine_ops);

CREATE TABLE mod_ai_advisor.index_state (
  product_id uuid PRIMARY KEY,
  checksum text NOT NULL,
  indexed_at timestamptz NOT NULL DEFAULT now()
);
