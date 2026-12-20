-- Additional services a traveler can add at booking: Visa Services and Flights.
-- Staff set the price per traveler on each trip; NULL means the trip doesn't offer it.
ALTER TABLE trips ADD COLUMN visa_service_cents INTEGER CHECK (visa_service_cents IS NULL OR visa_service_cents >= 0);
ALTER TABLE trips ADD COLUMN flight_cents INTEGER CHECK (flight_cents IS NULL OR flight_cents >= 0);

-- What each traveler chose, and their top 3 departure airports (JSON array of codes, 1st choice first).
ALTER TABLE travelers ADD COLUMN addon_visa INTEGER NOT NULL DEFAULT 0;
ALTER TABLE travelers ADD COLUMN addon_flight INTEGER NOT NULL DEFAULT 0;
ALTER TABLE travelers ADD COLUMN airports TEXT;

-- Prices locked in at booking time, so later price changes never change a booking.
ALTER TABLE reservations ADD COLUMN visa_unit_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN flight_unit_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN visa_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN flight_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN addons_cents INTEGER NOT NULL DEFAULT 0;
