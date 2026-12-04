CREATE TABLE IF NOT EXISTS scanner_retired_links (
    url_key TEXT PRIMARY KEY,
    http_status INTEGER NOT NULL CHECK (http_status IN (404, 410)),
    checked_at TEXT NOT NULL,
    run_id INTEGER NOT NULL,
    offers_removed INTEGER NOT NULL CHECK (offers_removed >= 0)
);

CREATE INDEX IF NOT EXISTS scanner_retired_links_run ON scanner_retired_links(run_id);
