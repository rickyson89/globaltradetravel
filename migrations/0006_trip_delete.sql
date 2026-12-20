-- Deleting a trip that has bookings keeps the row (bookings point to it) but hides it from the website and the trip list.
ALTER TABLE trips ADD COLUMN deleted_at TEXT;
