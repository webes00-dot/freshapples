import { scannerRun } from './scanner-ingest.js';

export function catalogLinkKey(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    return url.origin + url.pathname.replace(/\/+$/, '') + url.search;
  } catch {
    return '';
  }
}

const RETIRE = `
INSERT INTO scanner_retired_links (url_key, http_status, checked_at, run_id, offers_removed)
SELECT json_extract(value, '$.key'), json_extract(value, '$.status'), ?2, ?3,
       json_extract(value, '$.offers_removed')
FROM json_each(?1)
WHERE true
ON CONFLICT(url_key) DO NOTHING
`;

export async function retireScannerLinks(request, db) {
  if (request.method !== 'POST') return new Response('Method not allowed', {status: 405});
  const runId = await scannerRun(request);
  if (!runId) return new Response('Unauthorized scanner workflow', {status: 401});
  const input = await request.text();
  if (input.length > 230_000) return new Response('Link batch too large', {status: 413});
  let rows;
  try {
    rows = JSON.parse(input);
  } catch {
    return new Response('Invalid link batch', {status: 400});
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 100 ||
      !rows.every(row => row && typeof row.key === 'string' && row.key.length <= 2048
        && catalogLinkKey(row.key) === row.key && [404, 410].includes(row.status)
        && Number.isSafeInteger(row.offers_removed) && row.offers_removed >= 0 && row.offers_removed <= 10000)) {
    return new Response('Invalid link evidence', {status: 400});
  }
  const result = await db.prepare(RETIRE).bind(JSON.stringify(rows), new Date().toISOString(), runId).run();
  return Response.json({links_retired: result.meta.changes}, {headers: {'Cache-Control': 'no-store'}});
}
