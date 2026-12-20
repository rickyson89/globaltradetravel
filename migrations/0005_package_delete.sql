-- Deleting a price/package that already has bookings keeps the row (bookings point to it) but hides it everywhere.
ALTER TABLE packages ADD COLUMN deleted_at TEXT;
