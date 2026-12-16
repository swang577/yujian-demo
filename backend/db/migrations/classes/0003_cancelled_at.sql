-- When an enrolment was cancelled, for operations reporting. A trigger covers every cancel path.
ALTER TABLE mod_classes.enrollment ADD COLUMN cancelled_at timestamptz;

CREATE FUNCTION mod_classes.stamp_enrollment_cancel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    NEW.cancelled_at = now();
  ELSIF NEW.status <> 'cancelled' THEN
    NEW.cancelled_at = NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER enrollment_cancelled_at BEFORE UPDATE OF status ON mod_classes.enrollment
  FOR EACH ROW EXECUTE FUNCTION mod_classes.stamp_enrollment_cancel();
