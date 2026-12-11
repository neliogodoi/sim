CREATE TABLE IF NOT EXISTS upload_diagnostics (
	reference TEXT PRIMARY KEY,
	user_hash TEXT NOT NULL,
	created_at TEXT NOT NULL,
	report_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS upload_diagnostics_user_created
	ON upload_diagnostics (user_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS upload_diagnostics_created
	ON upload_diagnostics (created_at DESC);
