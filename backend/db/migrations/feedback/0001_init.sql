CREATE SCHEMA IF NOT EXISTS mod_feedback;

CREATE TABLE mod_feedback.feedback (
  id uuid PRIMARY KEY,
  user_id uuid,
  category text NOT NULL CHECK (category IN ('bug', 'suggestion', 'complaint', 'other')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
  app_version text,
  platform text CHECK (platform IN ('ios', 'android', 'web')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX feedback_status_idx ON mod_feedback.feedback (status, created_at DESC, id);
CREATE INDEX feedback_user_idx ON mod_feedback.feedback (user_id);
