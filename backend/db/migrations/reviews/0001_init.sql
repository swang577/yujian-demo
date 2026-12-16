CREATE SCHEMA IF NOT EXISTS mod_reviews;

CREATE TABLE mod_reviews.review (
  id uuid PRIMARY KEY,
  author_account_id uuid NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  rating smallint NOT NULL,
  title text,
  body text NOT NULL,
  context jsonb NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  verification jsonb,
  status text NOT NULL,
  moderation jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_rating_chk CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT review_title_len CHECK (title IS NULL OR char_length(title) <= 120),
  CONSTRAINT review_body_len CHECK (char_length(body) BETWEEN 1 AND 3000),
  CONSTRAINT review_status_chk CHECK (status IN ('pending_review', 'published', 'rejected', 'removed')),
  CONSTRAINT review_author_target_uq UNIQUE (author_account_id, target_type, target_id)
);

CREATE INDEX review_target_status_idx ON mod_reviews.review (target_type, target_id, status);

CREATE TABLE mod_reviews.review_media (
  review_id uuid NOT NULL REFERENCES mod_reviews.review (id),
  asset_id uuid NOT NULL,
  sort_order integer NOT NULL,
  PRIMARY KEY (review_id, asset_id),
  CONSTRAINT review_media_sort_chk CHECK (sort_order >= 0 AND sort_order < 6)
);

CREATE TABLE mod_reviews.review_helpful (
  review_id uuid NOT NULL REFERENCES mod_reviews.review (id),
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id, account_id)
);

CREATE TABLE mod_reviews.review_edit_history (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES mod_reviews.review (id),
  snapshot jsonb NOT NULL,
  edited_at timestamptz NOT NULL DEFAULT now(),
  edited_by_account_id uuid NOT NULL
);

CREATE INDEX review_edit_history_review_idx ON mod_reviews.review_edit_history (review_id, edited_at);

CREATE OR REPLACE FUNCTION mod_reviews.reject_history_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'review_edit_history is append-only';
END;
$$;

CREATE TRIGGER review_edit_history_append_only
  BEFORE UPDATE OR DELETE ON mod_reviews.review_edit_history
  FOR EACH ROW EXECUTE FUNCTION mod_reviews.reject_history_mutation();
