-- Site photos stored in the database (copied from the old WordPress uploads before the domain moves).
CREATE TABLE IF NOT EXISTS site_images (
  name       TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  chunks     INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE TABLE IF NOT EXISTS site_image_chunks (
  name TEXT NOT NULL,
  seq  INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (name, seq)
);
