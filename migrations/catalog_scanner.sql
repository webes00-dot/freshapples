-- HOLD: do not apply to the live catalog D1 yet.
-- Scanner writeback is disabled until the D1 schema, retailer crosswalk,
-- and field-level ownership/preservation tests are approved.
-- This table definition is a proposed staging schema, not evidence that the
-- table exists in the current database.
CREATE TABLE IF NOT EXISTS scanner_offers (
    offer_key TEXT PRIMARY KEY,
    retailer_key TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    public_json TEXT NOT NULL
);
