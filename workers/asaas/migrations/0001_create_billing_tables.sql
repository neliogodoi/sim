CREATE TABLE IF NOT EXISTS checkouts (
	checkout_id TEXT PRIMARY KEY,
	wedding_id TEXT NOT NULL,
	owner_uid TEXT NOT NULL,
	external_reference TEXT NOT NULL UNIQUE,
	status TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS checkouts_owner_wedding_created
	ON checkouts (owner_uid, wedding_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
	event_id TEXT PRIMARY KEY,
	received_at TEXT NOT NULL
);
