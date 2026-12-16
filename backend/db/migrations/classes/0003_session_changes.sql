-- Where a moved session came from, so the recurrence job does not create that occurrence again.
ALTER TABLE mod_classes.class_session ADD COLUMN moved_from timestamptz;
