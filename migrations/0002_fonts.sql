-- Fonts each app uploaded through the admin API, used in that app's renders.
CREATE TABLE IF NOT EXISTS fonts (
  app TEXT NOT NULL,
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (app, file)
);
