-- Seats for the whole trip, shared by all its prices (e.g. shared + single room). NULL = no trip-wide limit.
ALTER TABLE trips ADD COLUMN capacity INTEGER CHECK (capacity IS NULL OR capacity >= 0);
