-- Monthly interest (7% APR after 90 interest-free days): count of monthly charges added so far.
ALTER TABLE reservations ADD COLUMN interest_months INTEGER NOT NULL DEFAULT 0;
-- Trip transfers: how many times this booking moved to a different trip.
ALTER TABLE reservations ADD COLUMN transfers INTEGER NOT NULL DEFAULT 0;
