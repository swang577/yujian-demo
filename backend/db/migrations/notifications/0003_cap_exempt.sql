-- SMS a venue's own cancellation or change causes: not held back by the member's daily limit.
ALTER TABLE core_notifications.delivery_log ADD COLUMN cap_exempt boolean NOT NULL DEFAULT false;
