import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import model from '../catalog-model.js';

const formNames = {
  flower: 'Flower', preroll: 'Preroll', prerolls: 'Preroll', 'pre roll': 'Preroll',
  'pre rolls': 'Preroll', vape: 'Vape', vapes: 'Vape', concentrate: 'Concentrates',
  concentrates: 'Concentrates',
};
const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const formName = value => Object.hasOwn(formNames, key(value)) ? formNames[key(value)] : null;
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const count = value => Number.isSafeInteger(Number(value)) ? positive(value) : null;
const distinct = items => [...new Set(items.filter(value => value !== null && value !== undefined && value !== ''))];
const gram = String.raw`(\d+(?:\.\d+)?|\.\d+)\s*g(?:rams?)?`;
const packNumber = String.raw`([1-9]\d*)`;
const explicitPack = new RegExp(String.raw`(?<![\w.])${packNumber}\s*[x×]\s*${gram}\b`, 'gi');
const explicitUnit = new RegExp(String.raw`(?<![\w.])${gram}\s*(?:ea(?:ch)?|per\s+(?:unit|piece))\b`, 'gi');
const explicitQuantity = /\b([1-9]\d*)\s*[- ]?\s*(?:packs?|pck|pk|ct|count)\b/gi;
const formSignals = {
  Preroll: /\b(?:pre ?rolls?|joints?|blunts?)\b/,
  Vape: /\b(?:vapes?|cartridges?|carts?|dispos?|disposables?|aio)\b/,
};

function sourcePage(value) {
  try {
    const {hostname, pathname} = new URL(value);
    const form = formName(pathname.match(/\/(?:rec|med)\/([^/]+)\/pdp\//i)?.[1]);
    const variant = pathname.match(/\/v\/([^/]+)\/?$/i)?.[1];
    const direct = /\/(?:pdp|products?|product)\//i.test(pathname);
    const identity = variant || (direct && pathname.replace(/\/$/, ''));
    return {form, identity: identity ? hostname + '/' + identity : null};
  } catch {
    return {form: null, identity: null};
  }
}

function inspect(row) {
  const flags = new Set();
  const title = distinct([row.raw_scanned_product_name, row.observed_product_name, row.product_name]).join(' | ');
  const sourceDescription = text(row.source_description);
  const labels = key(title + ' ' + sourceDescription).replace(/\b(?:add to|in) cart\b/g, '');
  const page = sourcePage(row.url || row.source_url);
  const normalizedForm = model.typeOf(row);
  const normalizedExtract = model.extractTypeOf(row, normalizedForm);
  const reviewedIdentity = row.reviewed_identity === true || row.reviewed_identity === 1
    || row.product_family_decision === 'owner_confirmed_exact_listing';
  const verifiedForm = formName(row.verified_product_form);
  const verifiedExtract = text(row.verified_extract_type) || null;
  const statedForm = formName(row.product_form);
  const originalForm = formName(row.source_product_form);
  const displayedCategory = formName(row.category);
  const sourceCategory = formName(row.source_category);
  const titleForms = Object.entries(formSignals).filter(([, pattern])=>pattern.test(labels)).map(([form])=>form);
  const formClaims = distinct([displayedCategory, sourceCategory, statedForm, originalForm, verifiedForm, page.form, ...titleForms]);
  if (formClaims.length > 1) flags.add('conflicting_form_evidence');
  if (verifiedForm && normalizedForm !== verifiedForm) flags.add('verified_form_disagrees_with_display');
  const sourceFormMatches = Boolean((statedForm === normalizedForm && statedForm) || (originalForm === normalizedForm && originalForm)
    || titleForms.includes(normalizedForm) || (normalizedForm === 'Concentrates' && /\b(?:concentrates?|dabs?)\b/.test(labels)));
  if (normalizedExtract?.inferred) flags.add('assumed_extraction');
  if (normalizedExtract?.inferred && !verifiedForm && !sourceFormMatches) flags.add('assumed_extraction_without_form_evidence');
  const verifiedExtractGroup = /\bdistillates?\b/i.test(verifiedExtract) ? 'Distillate'
    : /\b(?:rosins?|resins?)\b/i.test(verifiedExtract) ? 'Rosin / Resin' : null;
  if (verifiedExtractGroup && verifiedExtractGroup !== normalizedExtract?.category) {
    flags.add('verified_extraction_disagrees_with_display');
  }
  const extractText = key([title, sourceDescription, row.extract_type, verifiedExtract].join(' '));
  if (/\bdistillates?\b/.test(extractText) && /\b(?:rosins?|resins?)\b/.test(extractText)) flags.add('multiple_extract_terms_review');

  const packs = [...title.matchAll(explicitPack)];
  const quantities = distinct([count(row.pack_count), ...packs.map(x=>count(x[1])),
    ...[...title.matchAll(explicitQuantity)].map(x=>count(x[1]))]);
  const units = distinct([positive(row.unit_g), positive(row.unit_weight_g), ...packs.map(x=>positive(x[2])),
    ...[...title.matchAll(explicitUnit)].map(x=>positive(x[1]))]);
  const total = positive(row.total_package_g ?? row.package_g);
  if (quantities.length > 1) flags.add('conflicting_package_quantities');
  if (units.length > 1) flags.add('conflicting_unit_weights');
  const derived = quantities.length === 1 && units.length === 1 ? quantities[0] * units[0] : null;
  if (total && derived && Math.abs(total - derived) > 0.02 + Number.EPSILON) flags.add('package_weight_conflict');
  if (quantities.some(n=>n > 1) && !units.length) flags.add('multipack_unit_weight_missing');

  const observed = positive(row.price) ?? (positive(row.price_cents) ? Number(row.price_cents)/100 : null);
  const regular = positive(row.regular_price);
  const promotional = positive(row.promotional_price ?? row.promo_price ?? row.sale_price);
  const priceSelection = key(row.price_selection);
  const promotionLabel = /\b(?:offer|buy \d+|sale|promo(?:tion)?)\b/.test(labels);
  if ((promotionLabel || priceSelection === 'sale') && (!regular || !promotional)) flags.add('promotion_price_components_missing');
  if (regular && promotional && promotional > regular) flags.add('promotion_exceeds_regular_price');
  if (priceSelection === 'sale' && promotional && observed && Math.abs(promotional - observed) > 0.005) flags.add('observed_sale_price_conflict');

  return {
    id: row.id ?? row.offer_key ?? null, retailer: row.retailer_id || row.store_id || row.retailer_key || null,
    checked_at: row.checked_at || row.observed_at || null, source_url: row.url || row.source_url || null,
    source_product_id: row.source_product_id || row.source_id || null,
    name: text(row.master_strain || row.strain || row.product_name), brand: text(row.brand_family || row.brand),
    source_description_present: Boolean(sourceDescription), raw_title_present: Boolean(text(row.raw_scanned_product_name || row.observed_product_name)),
    source_category: row.source_category ?? null, displayed_category: row.category ?? null,
    form: {displayed: normalizedForm, verified: verifiedForm, claimed: formClaims},
    extraction: {displayed: normalizedExtract?.category ?? null, assumed: Boolean(normalizedExtract?.inferred), verified: verifiedExtract},
    weight: {recorded_total_g: total, advertised_quantities: quantities, advertised_unit_g: units, calculated_total_g: derived},
    price: {observed, regular, promotional, selection: priceSelection || null},
    reviewed_identity: reviewedIdentity, stable_source_identity: row.source_product_id || row.source_id || page.identity,
    flags,
  };
}

function group(map, identity, item) {
  if (!map.has(identity)) map.set(identity, []);
  map.get(identity).push(item);
}

function sortedCounts(items) {
  const values = new Map();
  for (const item of items) for (const flag of item.flags) values.set(flag, (values.get(flag) || 0) + 1);
  return Object.fromEntries([...values].sort(([a],[b])=>a.localeCompare(b)));
}

export function auditClassification(rows) {
  const digest = () => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const beforeDigest = digest();
  const findings = rows.map(inspect);
  const sourceGroups = new Map();
  const candidates = new Map();
  for (const row of findings) {
    if (!row.retailer) continue;
    if (row.stable_source_identity) group(sourceGroups, JSON.stringify([row.retailer, row.stable_source_identity]), row);
    if (row.checked_at && row.name && row.brand && row.weight.recorded_total_g && row.price.observed) {
      const candidateKey = [row.retailer,row.checked_at,key(row.brand),key(row.name),row.weight.recorded_total_g,row.price.observed];
      group(candidates, JSON.stringify(candidateKey), row);
    }
  }
  let repeatedSourceGroups = 0;
  let repeatedSourceRecords = 0;
  for (const rowsAtSource of sourceGroups.values()) {
    if (rowsAtSource.length < 2) continue;
    repeatedSourceGroups++;
    repeatedSourceRecords += rowsAtSource.length;
    const forms = distinct(rowsAtSource.map(row=>row.form.displayed));
    if (forms.length > 1) for (const row of rowsAtSource) row.flags.add('stable_source_form_conflict');
  }
  for (const possibleMatch of candidates.values()) {
    if (distinct(possibleMatch.map(row=>row.form.displayed)).length > 1) {
      for (const row of possibleMatch) row.flags.add('possible_cross_form_duplicate');
    }
  }
  const afterDigest = digest();
  return {
    before: {
      records: rows.length, sha256: beforeDigest,
      missing: {
        source_description: findings.filter(x=>!x.source_description_present).length,
        raw_title: findings.filter(x=>!x.raw_title_present).length,
        source_category: findings.filter(x=>!x.source_category).length,
        verified_product_form: findings.filter(x=>!x.form.verified).length,
        verified_extract_type: findings.filter(x=>!x.extraction.verified).length,
        package_quantity: findings.filter(x=>!x.weight.advertised_quantities.length).length,
        unit_weight: findings.filter(x=>!x.weight.advertised_unit_g.length).length,
        recorded_package_weight: findings.filter(x=>!x.weight.recorded_total_g).length,
        regular_price: findings.filter(x=>!x.price.regular).length,
        promotional_price: findings.filter(x=>!x.price.promotional).length,
      },
      assumed_extraction_labels: findings.filter(x=>x.extraction.assumed).length,
      reviewed_identities: findings.filter(x=>x.reviewed_identity).length,
    },
    after: {
      records: rows.length, sha256: afterDigest, input_preserved: beforeDigest === afterDigest,
      reviewed_identities_preserved: beforeDigest === afterDigest ? findings.filter(x=>x.reviewed_identity).length : null,
      verified_form_inputs_preserved: beforeDigest === afterDigest ? findings.filter(x=>x.form.verified).length : null,
      verified_extract_inputs_preserved: beforeDigest === afterDigest ? findings.filter(x=>x.extraction.verified).length : null,
      records_flagged: findings.filter(x=>x.flags.size).length,
      repeated_source_groups: repeatedSourceGroups, repeated_source_records: repeatedSourceRecords,
      flags: sortedCounts(findings),
    },
    review: findings.filter(row=>row.flags.size).map(row=>({...row,flags:[...row.flags].sort()})),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const filename = process.argv[2];
  if (!filename) throw Error('Usage: node scripts/audit-classification.mjs PATH_TO_CATALOG_JSON');
  const data = JSON.parse(readFileSync(filename, 'utf8'));
  const rows = Array.isArray(data) ? data : data.catalog;
  if (!Array.isArray(rows) || !rows.every(row=>row && typeof row === 'object' && !Array.isArray(row))) {
    throw Error('Expected an array of catalog records or an object with a catalog array.');
  }
  process.stdout.write(JSON.stringify(auditClassification(rows), null, 2) + '\n');
}
