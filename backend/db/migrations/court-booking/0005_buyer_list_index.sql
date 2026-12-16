-- A member lists their own bookings across venues, by start time.
CREATE INDEX court_booking_buyer_start_idx ON mod_court_booking.court_booking (buyer_user_id, start_at, id);
