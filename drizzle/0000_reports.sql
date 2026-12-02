CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  latitude REAL NOT NULL CHECK (latitude BETWEEN -85 AND 85),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius INTEGER NOT NULL CHECK (radius IN (0, 150, 300, 500)),
  place TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  CHECK (expires_at IS NULL OR expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX reports_created_index ON reports (created_at DESC);
--> statement-breakpoint
CREATE INDEX reports_expiration_index ON reports (expires_at);
