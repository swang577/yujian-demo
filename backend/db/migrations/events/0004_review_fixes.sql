-- When the time last moved with signups in place. Whoever signed up before may still cancel for a full refund.
ALTER TABLE mod_events.event ADD COLUMN schedule_changed_at timestamptz;

ALTER TABLE mod_events.entry
  -- The offer deadline, kept while the offered place sits on an order.
  ADD COLUMN offer_expires_at timestamptz,
  -- The minute job tries the longest-waiting refunds first, so failing ones cannot starve the rest.
  ADD COLUMN refund_attempted_at timestamptz;
