import { SCAN_TIMESTAMP, scannerRun } from './scanner-ingest.js';

const headers = {'Cache-Control': 'no-store'};
const LEGACY_STATUS = 'scanner_status';
const PUBLIC_STATUS = 'scanner_public_status';
export const latestScanQuery = 'SELECT checked_at FROM scanner_public_status WHERE id = 1';
const selectStatus = table => `SELECT run_id, completed_at, listings_added, listings_removed FROM ${table} WHERE id = 1`;

async function readStatus(db, table) {
  try {
    return await db.prepare(selectStatus(table)).first();
  } catch (error) {
    if (!String(error).includes('no such table: ' + table)) throw error;
    return null;
  }
}

export async function publishedScanStatus(db) {
  const status = await readStatus(db, PUBLIC_STATUS);
  if (status) return Response.json({...status, scope: 'public_catalog'}, {headers});
  const legacy = await readStatus(db, LEGACY_STATUS);
  return legacy && Response.json(legacy, {headers});
}

export async function publishScanStatus(request, db, action) {
  if (request.method !== 'POST') return new Response('Method not allowed', {status: 405});
  const runId = await scannerRun(request);
  if (!runId) return new Response('Unauthorized scanner workflow', {status: 401});
  // Lets the workflow wait for the Worker to deploy before writing any batches.
  if (action === 'ready' || action === 'ready-live-scan') return Response.json({ready: true}, {headers});

  const input = await request.text();
  if (input.length > 1024) return new Response('Scan status too large', {status: 413});
  let report;
  try {
    report = JSON.parse(input);
  } catch {
    return new Response('Invalid scan status', {status: 400});
  }
  const {checked_at, listings_added, listings_removed} = report ?? {};
  const publicCatalog = action === 'publish-public';
  if (typeof checked_at !== 'string' || !SCAN_TIMESTAMP.test(checked_at)
      || !Number.isFinite(Date.parse(checked_at))
      || !Number.isSafeInteger(listings_added) || listings_added < 0
      || (publicCatalog && (!Number.isSafeInteger(listings_removed) || listings_removed < 0))) {
    return new Response('Invalid scan status', {status: 400});
  }

  const table = publicCatalog ? PUBLIC_STATUS : LEGACY_STATUS;
  const totals = publicCatalog
    ? 'SELECT 1, ?1, ?2, ?3, ?4, ?5'
    : 'SELECT 1, ?1, ?2, ?3, ?4, coalesce(sum(offers_removed), 0) FROM scanner_retired_links WHERE run_id = ?1';
  const values = [runId, checked_at, new Date().toISOString(), listings_added];
  if (publicCatalog) values.push(listings_removed);
  const [, , saved] = await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS ${table} (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      run_id INTEGER NOT NULL,
      checked_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      listings_added INTEGER NOT NULL,
      listings_removed INTEGER NOT NULL
    )`),
    db.prepare(`INSERT INTO ${table}
      ${totals}
      ON CONFLICT(id) DO UPDATE SET
        run_id = excluded.run_id,
        checked_at = excluded.checked_at,
        completed_at = excluded.completed_at,
        listings_added = excluded.listings_added,
        listings_removed = excluded.listings_removed
      WHERE excluded.checked_at > ${table}.checked_at`)
      .bind(...values),
    db.prepare(selectStatus(table) + ' AND checked_at = ?').bind(checked_at),
  ]);
  const status = saved.results[0];
  return status ? Response.json(status, {headers})
    : new Response('A newer scan is already published', {status: 409});
}
