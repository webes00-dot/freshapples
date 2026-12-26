import { ingestScannerOffers, scannerRun, SCAN_TIMESTAMP } from './scanner-ingest.js';
import { latestScanQuery, publishScanStatus, publishedScanStatus } from './scan-status.js';
import { scannerEntities } from './scanner-entities.js';
import { liveCatalog } from './live-catalog.js';
import { reconcileMasterCards } from './master-cards.js';
import { loadPublicationRules, publicationAsset, publicationState } from './catalog-publication.js';
import { retireScannerLinks } from './scanner-retired-links.js';
import { onRequestPost, onRequestGet } from '../functions/api/feedback.js';
import { onRequestGet as reviewsGet, onRequestPost as reviewsPost } from '../functions/api/reviews.js';
import { onRequestPost as flagReview } from '../functions/api/reviews/flag.js';
import { onRequestGet as moderationGet, onRequestPost as moderationPost } from '../functions/api/reviews/moderate.js';


// Keep the revision check short-lived so scan publications and admin edits
// still select a new catalog, while consecutive requests skip D1 entirely.
const catalogPaths = ['/data/site-data.json', '/data/catalog.json', '/data/brands.json', '/data/retailer_locations.json', '/data/published-strains.json', '/data/business_tags.json', '/data/market-price-catalog.json'];
const catalogStateTtl = 15;
const cacheVersion = 'edge-catalog-v30';
const primaryCatalog = (env) => ({
  ...env,
  CATALOG_DB: env.CATALOG_DB.withSession?.('first-primary') ?? env.CATALOG_DB,
});

function edgeKey(url, path, params = {}) {
  const key = new URL(path, url.origin);
  key.search = new URLSearchParams({cache: cacheVersion, ...params});
  return new Request(key);
}

async function readEdge(key) {
  try {
    return await caches.default.match(key);
  } catch (error) {
    console.warn('Catalog edge cache read failed', error);
  }
}

function writeEdge(ctx, key, response, ttl) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'public, max-age=' + ttl);
  const entry = new Response(response.clone().body, {headers});
  ctx.waitUntil(caches.default.put(key, entry).catch(error => {
    console.warn('Catalog edge cache write failed', error);
  }));
}

async function readCatalogState(url, env, ctx) {
  const key = edgeKey(url, '/data/site-data.json', {part: 'state'});
  const cached = await readEdge(key);
  if (cached) return {state: await cached.json(), hit: true};

  const {CATALOG_DB: db} = primaryCatalog(env);
  const [links, publication, scan] = await db.batch([
    db.prepare('SELECT coalesce(max(rowid), 0) AS revision FROM scanner_retired_links'),
    db.prepare(publicationState),
    db.prepare(latestScanQuery),
  ]);
  const state = {
    links: links.results[0].revision,
    publication: publication.results[0].revision,
    scan: scan.results[0]?.checked_at ?? '',
  };
  writeEdge(ctx, key, Response.json(state), catalogStateTtl);
  return {state, hit: false};
}

async function responseValidator(response) {
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
  return 'W/"' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') + '"';
}

function publicCatalogResponse(request, response, cacheHit, stateHit) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-cache');
  headers.set('X-MNtrees-Catalog-Cache', cacheHit ? 'HIT' : 'MISS');
  headers.set('X-MNtrees-Catalog-State', stateHit ? 'HIT' : 'MISS');
  const etag = headers.get('ETag');
  const validators = request.headers.get('If-None-Match')?.split(',') ?? [];
  if (etag && validators.some(value => {
    const tag = value.trim();
    return tag === '*' || tag.replace(/^W\//, '') === etag.replace(/^W\//, '');
  })) {
    headers.delete('Content-Length');
    return new Response(null, {status: 304, headers});
  }
  return new Response(request.method === 'HEAD' ? null : response.body, {headers});
}

async function cachedLiveCatalog(request, env, ctx) {
  const url = new URL(request.url);
  let metadata;
  try {
    metadata = await readCatalogState(url, env, ctx);
  } catch (error) {
    console.error('Catalog revision unavailable', error);
    return new Response('Catalog temporarily unavailable', {status: 503});
  }
  const {state, hit} = metadata;
  const key = edgeKey(url, url.pathname, {...state, master: env.MASTER_CARDS === 'enabled'});
  const cached = await readEdge(key);
  if (cached) return publicCatalogResponse(request, cached, true, hit);

  const response = await liveCatalog(request, primaryCatalog(env), {
    revision: state.publication,
    checkedAt: state.scan || null,
  });
  if (!response.ok || response.headers.get('X-MNtrees-Catalog-Source') !== 'd1') return response;

  // Hash the actual response so a regenerated representation revalidates
  // correctly even if a data change shares the same revision.
  const headers = new Headers(response.headers);
  headers.set('ETag', await responseValidator(response.clone()));
  const result = new Response(response.body, {headers});
  writeEdge(ctx, key, result, url.pathname === '/data/market-price-catalog.json' ? 3600 : 300);
  return publicCatalogResponse(request, result, false, hit);
}

async function cachedScanStatus(request, env, ctx) {
  const url = new URL(request.url);
  const key = edgeKey(url, url.pathname);
  const cached = await readEdge(key);
  if (cached) {
    return new Response(cached.body, {headers: {'Cache-Control': 'no-store'}});
  }

  const {CATALOG_DB: db} = primaryCatalog(env);
  const status = await publishedScanStatus(db);
  if (!status) return null;
  const report = await status.clone().json();
  const response = report.scope === 'public_catalog' ||
    !(await db.prepare(publicationState).first()).has_hidden
    ? status : Response.json({completed_at: report.completed_at}, {headers: {'Cache-Control': 'no-store'}});
  writeEdge(ctx, key, response, catalogStateTtl);
  return response;
}

async function scanPreview(request) {
  const text = await request.text();
  if (text.length > 128) throw Error('Scan preview too large');
  const {checked_at} = JSON.parse(text || '{}');
  if (checked_at !== undefined && (typeof checked_at !== 'string'
      || !SCAN_TIMESTAMP.test(checked_at) || !Number.isFinite(Date.parse(checked_at)))) {
    throw Error('Invalid scan preview timestamp');
  }
  return checked_at;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if ((url.pathname.startsWith('/data/') && !catalogPaths.includes(url.pathname)) ||
      url.pathname === '/api/catalog-test' || url.pathname === '/api/reviews' ||
      (url.pathname === '/api/internal/scanner-offers' &&
        ['public-ids', 'master-cards', 'master-cards-preview'].includes(request.headers.get('X-MNtrees-Scan-Status')))) {
      if (env.CATALOG_DB) env = primaryCatalog(env);
    }
    if (url.pathname === '/scan-status.json' && request.method === 'GET' && env.CATALOG_DB) {
      try {
        const status = await cachedScanStatus(request, env, ctx);
        if (status) return status;
      } catch (error) {
        console.error('Scan status unavailable', error);
        return new Response('Scan status temporarily unavailable', {status: 503});
      }
    }
    if (url.pathname === '/api/internal/scanner-offers') {
      const statusAction = request.headers.get('X-MNtrees-Scan-Status');
      if (statusAction === 'master-cards' || statusAction === 'master-cards-preview') {
        if (request.method !== 'POST') return new Response('Method not allowed', {status: 405});
        if (!await scannerRun(request)) return new Response('Unauthorized scanner workflow', {status: 401});
        let checkedAt;
        try {
          checkedAt = await scanPreview(request);
        } catch {
          return new Response('Invalid scan preview', {status: 400});
        }
        try {
          return await reconcileMasterCards(request, env, {checkedAt, dryRun: statusAction === 'master-cards-preview'});
        } catch (error) {
          console.error('Master-card reconciliation failed', error);
          return new Response('Master cards temporarily unavailable', {status: 503});
        }
      }
      if (statusAction === 'links' || statusAction === 'public-ids') {
        if (request.method !== 'POST') return new Response('Method not allowed', {status: 405});
        if (!await scannerRun(request)) return new Response('Unauthorized scanner workflow', {status: 401});
        const catalogUrl = new URL('/data/catalog.json', url);
        let checkedAt;
        try {
          if (statusAction === 'public-ids') checkedAt = await scanPreview(request);
        } catch {
          return new Response('Invalid scan preview', {status: 400});
        }
        const response = await liveCatalog(new Request(catalogUrl), env, {
          checkedAt, includeUnpublished: statusAction === 'links',
        });
        if (!response.ok) return response;
        const listings = await response.json();
        const projection = statusAction === 'links'
          ? listings.map(({url}) => ({url}))
          : listings.map(({id}) => String(id ?? ''));
        return Response.json(projection, {headers: {'Cache-Control': 'no-store'}});
      }
      if (statusAction === 'retire-links') return retireScannerLinks(request, env.CATALOG_DB);
      if (['ready', 'ready-live-scan', 'publish', 'publish-public'].includes(statusAction)) {
        return publishScanStatus(request, env.CATALOG_DB, statusAction);
      }
      return ingestScannerOffers(request, env.CATALOG_DB);
    }
    if (url.pathname === '/api/internal/scanner-entities') {
      return scannerEntities(request, env.CATALOG_DB);
    }
    if (url.pathname === '/api/feedback') {
      if (request.method === 'POST') return onRequestPost({request, env});
      if (request.method === 'GET') return onRequestGet();
      return new Response('Method not allowed', {status: 405, headers: {'allow':'GET, POST'}});
    }
    if (url.pathname === '/api/reviews') {
      if (request.method === 'GET') {
        try {
          if (env.CATALOG_DB && (await env.CATALOG_DB.prepare(publicationState).first()).has_hidden) {
            const rules = await loadPublicationRules(env, request);
            if (rules.brandHidden(url.searchParams.get('brand')) || rules.strainHidden(url.searchParams.get('strain'))) {
              return Response.json({reviews: []}, {headers: {'Cache-Control': 'no-store'}});
            }
          }
          return reviewsGet({request, env});
        } catch {
          return new Response('Reviews temporarily unavailable', {status: 503});
        }
      }
      if (request.method === 'POST') return reviewsPost({request, env});
      return new Response('Method not allowed', {status: 405});
    }
    if (url.pathname === '/api/reviews/flag' && request.method === 'POST') return flagReview({request, env});
    if (url.pathname === '/api/reviews/moderate') {
      if (request.method === 'GET') return moderationGet({request, env});
      if (request.method === 'POST') return moderationPost({request, env});
      return new Response('Method not allowed', {status: 405});
    }
    if (url.pathname === '/api/catalog-test' && request.method === 'GET') {
      if (!env.CATALOG_DB) return new Response('Catalog database not configured', {status: 503});
      const response = await liveCatalog(new Request(new URL('/data/catalog.json', url)), env);
      if (!response.ok) return response;
      const products = (await response.json()).slice(0, 6).map(
        ({id, retailer, strain, brand, category, package_g, price, url}) =>
          ({id, retailer, strain, brand, category, grams: package_g, price, url}));
      return Response.json({products}, {headers: {'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'}});
    }
    if (['GET', 'HEAD'].includes(request.method) && catalogPaths.includes(url.pathname)) {
      if (!env.CATALOG_DB) return new Response('Catalog temporarily unavailable', {status: 503});
      return cachedLiveCatalog(request, env, ctx);
    }
    const publicationAssets = ['/data/review_candidates.json', '/data/market-price-history.json', '/data/market-price-monthly.json'];
    if (['GET', 'HEAD'].includes(request.method) && publicationAssets.includes(url.pathname)) {
      try {
        const state = await env.CATALOG_DB.prepare(publicationState).first();
        const response = await publicationAsset(new Request(request.url), env, state);
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        return new Response(request.method === 'HEAD' ? null : response.body, {status: response.status, headers});
      } catch {
        return new Response('Catalog temporarily unavailable', {status: 503});
      }
    }
    if (url.pathname.startsWith('/data/')) return new Response('Not found', {status: 404});
    // The former site used /map; keep one canonical map entrypoint.
    if (url.pathname === '/map' || url.pathname === '/map/') {
      return Response.redirect(new URL('/map.html', url), 302);
    }
    const response = await env.ASSETS.fetch(request);
    if (url.pathname === '/map.html' || url.pathname.startsWith('/data/')) {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store, max-age=0');
      return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
    }
    return response;
  }
};
