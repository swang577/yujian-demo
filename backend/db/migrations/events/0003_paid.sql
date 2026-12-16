-- S4 paid entries. The order that holds or paid for each place lives on the entry: a registration can be paid in
-- more than one order (a waitlisted place offered later gets its own).
ALTER TABLE mod_events.entry
  ADD COLUMN order_id uuid,
  ADD COLUMN paid_at timestamptz;

-- An order that has to be cancelled because one of its places was given up. Its other places are kept.
ALTER TABLE mod_events.registration ADD COLUMN void_order_id uuid;

CREATE INDEX entry_order_idx ON mod_events.entry (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX entry_refund_due_idx ON mod_events.entry (id) WHERE refund_status = 'requested';
CREATE INDEX entry_deadline_idx ON mod_events.entry (expires_at) WHERE status IN ('pending_payment', 'offered');
