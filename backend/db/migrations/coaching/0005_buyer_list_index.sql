-- A member lists their own lessons across venues, by start time.
CREATE INDEX lesson_booking_buyer_start_idx ON mod_coaching.lesson_booking (buyer_user_id, start_at, id);
