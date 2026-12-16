-- When a lesson was cancelled, for operations reporting. A trigger covers every cancel path.
ALTER TABLE mod_coaching.lesson_booking ADD COLUMN cancelled_at timestamptz;

CREATE FUNCTION mod_coaching.stamp_lesson_cancel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    NEW.cancelled_at = now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER lesson_booking_cancelled_at BEFORE UPDATE OF status ON mod_coaching.lesson_booking
  FOR EACH ROW EXECUTE FUNCTION mod_coaching.stamp_lesson_cancel();
