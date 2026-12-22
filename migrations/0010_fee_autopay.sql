-- Booking & Payment Service Fee (3% of trip + tax), locked per reservation.
ALTER TABLE reservations ADD COLUMN service_fee_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN service_fee_cents INTEGER NOT NULL DEFAULT 0;

-- Automatic monthly payments: one plan per reservation.
CREATE TABLE IF NOT EXISTS payment_plans (
  reservation_id   INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','off','failed','done')),
  payments_planned INTEGER NOT NULL,          -- how many automatic payments the traveler chose
  payments_made    INTEGER NOT NULL DEFAULT 0,
  next_date        TEXT,                      -- YYYY-MM-DD of the next automatic charge
  day_of_month     INTEGER NOT NULL,
  environment      TEXT NOT NULL CHECK (environment IN ('test','live')),
  customer_id      TEXT,                      -- Stripe customer
  payment_method   TEXT,                      -- Stripe saved card
  card_label       TEXT,                      -- e.g. "Visa •••• 4242"
  setup_session    TEXT,                      -- Stripe Checkout (setup) session that saved the card
  fail_count       INTEGER NOT NULL DEFAULT 0,
  last_error       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_plans_next ON payment_plans(status, next_date);
