import { isUnknownBrand } from './deli-brand.js';
import queries from './scanner-entity-queries.json' with { type: 'json' };
import { scannerRun } from './scanner-ingest.js';

const WRITE_OPERATIONS = {
  publish_observed_brand: validBrandPublication,
  publish_observed_retailer: validRetailerPublication,
};
const READ_ONLY_OPERATIONS = new Set(['retailers', 'brands', 'strains', 'aliases', 'reviews']);

function validName(name) {
  return typeof name === 'string' && name === name.trim() && name.length >= 2 && name.length <= 80
    && /[a-z]/i.test(name) && !/[<>\r\n\t]/.test(name);
}

function secureUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validBrandPublication([name, rawEvidence]) {
  if (!validName(name) || isUnknownBrand(name) || typeof rawEvidence !== 'string') return false;
  try {
    const evidence = JSON.parse(rawEvidence);
    return evidence.source === 'scanner' && evidence.name === name
      && validName(evidence.observed_brand) && !isUnknownBrand(evidence.observed_brand)
      && secureUrl(evidence.url)
      && Array.isArray(evidence.supporting_urls) && evidence.supporting_urls.length >= 1
      && evidence.supporting_urls.length <= 3 && evidence.supporting_urls.includes(evidence.url)
      && evidence.supporting_urls.every(secureUrl);
  } catch {
    return false;
  }
}

function validRetailerPublication([license, name, address, menu, website, rawEvidence]) {
  if (typeof license !== 'string' || !/^[A-Z0-9]+-L\d{2}-\d{6}-\d{2}-AUR$/.test(license)
      || !validName(name) || typeof address !== 'string' || address.length > 300
      || !/\bMN \d{5}(?:-\d{4})?$/.test(address) || !secureUrl(menu)
      || (website !== null && !secureUrl(website)) || typeof rawEvidence !== 'string') return false;
  try {
    const evidence = JSON.parse(rawEvidence);
    return evidence.source === 'scanner' && evidence.license === license && evidence.name === name
      && evidence.address === address && evidence.menu_url === menu
      && evidence.website_url === website && secureUrl(evidence.discovery_url);
  } catch {
    return false;
  }
}

function validOperation(command) {
  if (!command || typeof command.operation !== 'string'
      || (!READ_ONLY_OPERATIONS.has(command.operation) && !Object.hasOwn(WRITE_OPERATIONS, command.operation))
      || !Object.hasOwn(queries, command.operation)) return false;
  const { params, operation } = command;
  return Array.isArray(params) && params.length === queries[operation].params
    && params.every(value => value === null || Number.isSafeInteger(value)
      || (typeof value === 'string' && value.length <= 4000))
    && (!Object.hasOwn(WRITE_OPERATIONS, operation) || WRITE_OPERATIONS[operation](params));
}

export async function scannerEntities(request, db) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!await scannerRun(request)) return new Response('Unauthorized scanner workflow', { status: 401 });

  let commands;
  try {
    const input = await request.text();
    if (input.length > 100_000) return new Response('Entity batch too large', { status: 413 });
    commands = JSON.parse(input);
  } catch {
    return new Response('Invalid entity batch', { status: 400 });
  }
  if (!Array.isArray(commands) || !commands.length || commands.length > 25 || !commands.every(validOperation)) {
    return new Response('Invalid or write-prohibited entity operations', { status: 403 });
  }
  try {
    const statements = commands.map(({ operation, params }) => {
      const statement = db.prepare(queries[operation].sql);
      return params.length ? statement.bind(...params) : statement;
    });
    const results = await db.batch(statements);
    return Response.json(results.map(result => result.results), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Scanner entity reconciliation failed', error);
    return new Response('Entity reconciliation failed', { status: 500 });
  }
}
