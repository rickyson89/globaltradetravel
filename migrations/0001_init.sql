-- Global Trade Travel — Phase 1 schema (trips, packages, reservations, payments)
-- All money is stored in cents (integers). Dates are ISO strings (UTC).

CREATE TABLE IF NOT EXISTS trips (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  season        TEXT,                       -- e.g. "Spring 2027"
  location      TEXT,                       -- e.g. "Guangzhou, China"
  start_date    TEXT,                       -- YYYY-MM-DD (optional until announced)
  end_date      TEXT,
  summary       TEXT,                       -- one or two sentences for cards
  tags          TEXT,                       -- "Trade fair • Sourcing • Networking"
  overview      TEXT,
  itinerary     TEXT,                       -- JSON array [{day,title,body}]
  included      TEXT,                       -- JSON array of strings
  excluded      TEXT,                       -- JSON array of strings
  hotel         TEXT,
  transportation TEXT,
  policies      TEXT,
  image         TEXT,                       -- file name under /images/
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS packages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id        INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  description    TEXT,
  price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),     -- per traveler, before discount
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  services_cents INTEGER NOT NULL DEFAULT 0 CHECK (services_cents >= 0),
  deposit_pct    INTEGER NOT NULL DEFAULT 25 CHECK (deposit_pct BETWEEN 1 AND 100),
  capacity       INTEGER,                                        -- seats; NULL = unlimited
  active         INTEGER NOT NULL DEFAULT 1,
  sort           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_packages_trip ON packages(trip_id);

CREATE TABLE IF NOT EXISTS reservations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL UNIQUE,                          -- e.g. GTT-7K3Q9M
  trip_id         INTEGER NOT NULL REFERENCES trips(id),
  package_id      INTEGER NOT NULL REFERENCES packages(id),
  status          TEXT NOT NULL DEFAULT 'pending_payment'
                  CHECK (status IN ('pending_payment','deposit_paid','paid_in_full','cancelled','expired')),
  environment     TEXT NOT NULL CHECK (environment IN ('test','live')),
  pay_option      TEXT NOT NULL DEFAULT 'deposit' CHECK (pay_option IN ('deposit','full')),
  lead_name       TEXT NOT NULL,
  lead_email      TEXT NOT NULL,
  lead_phone      TEXT,
  travelers_count INTEGER NOT NULL CHECK (travelers_count BETWEEN 1 AND 20),
  -- price snapshot at booking time (never recalculated from the trip later)
  unit_price_cents    INTEGER NOT NULL,
  unit_discount_cents INTEGER NOT NULL,
  unit_services_cents INTEGER NOT NULL,
  subtotal_cents  INTEGER NOT NULL,
  tax_rate_bp     INTEGER NOT NULL,                              -- basis points, 1000 = 10%
  tax_cents       INTEGER NOT NULL,
  total_cents     INTEGER NOT NULL,
  deposit_pct     INTEGER NOT NULL,
  deposit_cents   INTEGER NOT NULL,
  paid_cents      INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_res_trip ON reservations(trip_id);
CREATE INDEX IF NOT EXISTS idx_res_email ON reservations(lead_email);

CREATE TABLE IF NOT EXISTS travelers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  position       INTEGER NOT NULL,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  email          TEXT,
  phone          TEXT,
  UNIQUE (reservation_id, position)
);

CREATE TABLE IF NOT EXISTS payments (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id    INTEGER NOT NULL REFERENCES reservations(id),
  kind              TEXT NOT NULL CHECK (kind IN ('initial','installment','additional')),
  amount_cents      INTEGER NOT NULL CHECK (amount_cents > 0),
  currency          TEXT NOT NULL DEFAULT 'usd',
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','expired','refunded','partially_refunded')),
  refunded_cents    INTEGER NOT NULL DEFAULT 0,
  environment       TEXT NOT NULL CHECK (environment IN ('test','live')),
  stripe_session_id TEXT NOT NULL UNIQUE,
  stripe_payment_intent TEXT UNIQUE,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  paid_at           TEXT
);
CREATE INDEX IF NOT EXISTS idx_pay_res ON payments(reservation_id);

-- Every Stripe event is recorded once; a repeat delivery is ignored.
CREATE TABLE IF NOT EXISTS stripe_events (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  environment TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,          -- 'system', 'stripe', 'staff'
  action     TEXT NOT NULL,
  ref        TEXT,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
