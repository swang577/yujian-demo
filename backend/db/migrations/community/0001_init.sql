CREATE SCHEMA IF NOT EXISTS mod_community;

CREATE TABLE mod_community.post (
  id uuid PRIMARY KEY,
  author_account_id uuid NOT NULL,
  sport_id text,
  type text NOT NULL,
  title text,
  body text NOT NULL,
  status text NOT NULL,
  moderation jsonb NOT NULL DEFAULT '{}'::jsonb,
  like_count integer NOT NULL DEFAULT 0,
  comment_count integer NOT NULL DEFAULT 0,
  save_count integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT post_type CHECK (type IN ('experience', 'guide', 'showoff', 'question')),
  CONSTRAINT post_status CHECK (status IN ('draft', 'pending_review', 'published', 'rejected', 'removed')),
  CONSTRAINT post_body_len CHECK (char_length(body) <= 5000),
  CONSTRAINT post_title_len CHECK (title IS NULL OR char_length(title) <= 120),
  CONSTRAINT post_counts_nonnegative CHECK (like_count >= 0 AND comment_count >= 0 AND save_count >= 0)
);

CREATE INDEX post_status_published_idx ON mod_community.post (status, published_at DESC);
CREATE INDEX post_author_idx ON mod_community.post (author_account_id, created_at DESC);

CREATE TABLE mod_community.post_link (
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  target_type text NOT NULL,
  target_id text NOT NULL,
  sort_order integer NOT NULL,
  PRIMARY KEY (post_id, target_type, target_id)
);

CREATE TABLE mod_community.post_media (
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  asset_id uuid NOT NULL,
  sort_order integer NOT NULL,
  PRIMARY KEY (post_id, asset_id)
);

CREATE TABLE mod_community.comment (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  parent_comment_id uuid REFERENCES mod_community.comment (id),
  author_account_id uuid NOT NULL,
  body text NOT NULL,
  status text NOT NULL,
  moderation jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comment_status CHECK (status IN ('visible', 'removed')),
  CONSTRAINT comment_body_len CHECK (char_length(body) <= 2000)
);

CREATE INDEX comment_post_idx ON mod_community.comment (post_id, created_at);

CREATE TABLE mod_community.post_like (
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, account_id)
);

CREATE TABLE mod_community.post_save (
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, account_id)
);

CREATE TABLE mod_community.content_report (
  id uuid PRIMARY KEY,
  reporter_account_id uuid NOT NULL,
  target_kind text NOT NULL,
  target_id uuid NOT NULL,
  reason_code text NOT NULL,
  note text,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_kind CHECK (target_kind IN ('post', 'comment')),
  CONSTRAINT report_status CHECK (status IN ('open', 'closed')),
  CONSTRAINT report_reason_len CHECK (char_length(reason_code) BETWEEN 1 AND 64),
  CONSTRAINT report_note_len CHECK (note IS NULL OR char_length(note) <= 500)
);

CREATE INDEX report_status_idx ON mod_community.content_report (status, created_at DESC);

CREATE TABLE mod_community.post_pin (
  sport_id text NOT NULL,
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  pinned_at timestamptz NOT NULL DEFAULT now(),
  pinned_by text NOT NULL,
  PRIMARY KEY (sport_id, post_id)
);

CREATE INDEX post_pin_sport_idx ON mod_community.post_pin (sport_id, pinned_at DESC);

CREATE OR REPLACE FUNCTION mod_community.enforce_pin_limit() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    SELECT count(*) FROM mod_community.post_pin WHERE sport_id = NEW.sport_id
  ) >= 3 THEN
    RAISE EXCEPTION 'pin_limit_exceeded' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER post_pin_limit
  BEFORE INSERT ON mod_community.post_pin
  FOR EACH ROW EXECUTE FUNCTION mod_community.enforce_pin_limit();

CREATE TABLE mod_community.spot_check_queue (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES mod_community.post (id),
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  reviewed_by text,
  CONSTRAINT spot_check_status CHECK (status IN ('open', 'cleared'))
);

CREATE UNIQUE INDEX spot_check_open_post_uidx
  ON mod_community.spot_check_queue (post_id)
  WHERE status = 'open';

CREATE INDEX spot_check_status_idx ON mod_community.spot_check_queue (status, enqueued_at DESC);
