-- A trip GTT has cancelled: shown with a "Cancelled" notice, never bookable (status is kept 'closed').
ALTER TABLE trips ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
