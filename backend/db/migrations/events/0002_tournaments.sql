-- S3. A club may delete its own draft and replace a draft's divisions; row level security still keeps it to one tenant.
GRANT DELETE ON mod_events.event, mod_events.division TO mod_events_rls;

-- The minute job looks for invitations past their deadline.
CREATE INDEX entry_invite_due_idx ON mod_events.entry (expires_at) WHERE status = 'invited';
