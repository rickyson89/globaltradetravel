-- Phase 2 (Traveler Portal) + Phase 3 (staff area)

-- Financing: interest-free 90 days from the deposit, then a one-time 5% charge on unpaid principal.
ALTER TABLE reservations ADD COLUMN deposit_paid_at TEXT;
ALTER TABLE reservations ADD COLUMN finance_charge_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN finance_assessed_at TEXT;
ALTER TABLE reservations ADD COLUMN cancelled_at TEXT;
ALTER TABLE reservations ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;  -- money returned; paid_cents is already net of it

-- Per-traveler travel preparation
ALTER TABLE travelers ADD COLUMN visa_status TEXT NOT NULL DEFAULT 'not_started';
ALTER TABLE travelers ADD COLUMN flight_status TEXT NOT NULL DEFAULT 'not_booked';
ALTER TABLE travelers ADD COLUMN flight_details TEXT;
ALTER TABLE travelers ADD COLUMN emergency_name TEXT;
ALTER TABLE travelers ADD COLUMN emergency_phone TEXT;
ALTER TABLE travelers ADD COLUMN emergency_relation TEXT;

-- Manual (non-Stripe) payments and refunds recorded by staff
ALTER TABLE payments ADD COLUMN method TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE payments ADD COLUMN note TEXT;
ALTER TABLE payments ADD COLUMN recorded_by TEXT;

CREATE TABLE IF NOT EXISTS refunds (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  payment_id     INTEGER REFERENCES payments(id),
  amount_cents   INTEGER NOT NULL CHECK (amount_cents > 0),
  method         TEXT NOT NULL,                 -- 'stripe' (automatic) or 'manual'
  environment    TEXT NOT NULL CHECK (environment IN ('test','live')),
  reference      TEXT,                          -- Stripe refund/charge id or a note
  recorded_by    TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_refunds_res ON refunds(reservation_id);

-- Travel documents: staff request, traveler uploads, staff approves or asks again.
CREATE TABLE IF NOT EXISTS documents (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  traveler_id    INTEGER NOT NULL REFERENCES travelers(id) ON DELETE CASCADE,
  doc_type       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','uploaded','approved','rejected')),
  note           TEXT,                          -- staff note to traveler (e.g. why it was rejected)
  file_name      TEXT,
  mime           TEXT,
  size_bytes     INTEGER,
  chunks         INTEGER NOT NULL DEFAULT 0,
  requested_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  uploaded_at    TEXT,
  reviewed_at    TEXT,
  reviewed_by    TEXT,
  UNIQUE (traveler_id, doc_type)
);
CREATE INDEX IF NOT EXISTS idx_docs_res ON documents(reservation_id);
CREATE INDEX IF NOT EXISTS idx_docs_status ON documents(status);

-- File contents, split into chunks under D1's row size limit.
CREATE TABLE IF NOT EXISTS document_chunks (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  data        BLOB NOT NULL,
  PRIMARY KEY (document_id, seq)
);

CREATE TABLE IF NOT EXISTS staff (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff')),
  pass_hash   TEXT NOT NULL,
  pass_salt   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 1,
  last_login  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- One-time sign-in links for travelers (only a hash of the token is stored)
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  author         TEXT NOT NULL,
  body           TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Reminder emails already sent (so each is sent once)
CREATE TABLE IF NOT EXISTS reminders_sent (
  key     TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
