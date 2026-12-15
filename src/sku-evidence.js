import catalogModel from '../catalog-model.js';
import { isUnknownBrand } from './deli-brand.js';
import { explicitWeight, offerQuality } from './offer-quality.js';

const priorSkuQuery = `
WITH requested AS (
  SELECT 'scanner:' || json_extract(value, '$.id') AS offer_key,
         lower(trim(json_extract(value, '$.product_name'))) AS title,
         coalesce(nullif(json_extract(value, '$.source_id'), ''),
                  nullif(json_extract(value, '$.raw_source.variant_id'), '')) AS variant
  FROM json_each(?)
)
SELECT o.offer_key AS evidence_key, o.observed_at, o.public_json AS offer_json
FROM scanner_offers o
WHERE o.offer_key IN (SELECT offer_key FROM requested)
   OR lower(trim(json_extract(o.public_json, '$.product_name'))) IN (SELECT title FROM requested)
   OR coalesce(nullif(json_extract(o.public_json, '$.source_id'), ''),
               nullif(json_extract(o.public_json, '$.raw_source.variant_id'), '')) IN (SELECT variant FROM requested)
UNION ALL
SELECT p.source_key, NULL,
       json_object('id', json_extract(p.raw_json, '$[0]'),
                   'store_id', coalesce(nullif(r.license_id, ''), r.source_key),
                   'product_name', json_extract(p.raw_json, '$[2]'),
                   'category', json_extract(p.raw_json, '$[5]'),
                   'package_g', json_extract(p.raw_json, '$[6]'),
                   'url', json_extract(p.raw_json, '$[8]'),
                   'strain', s.canonical_name,
                   'brand', b.canonical_name,
                   'price', json_extract(p.raw_json, '$[7]'))
FROM products p
JOIN retailers r ON r.id = p.retailer_id
JOIN brands b ON b.id = p.brand_id
JOIN strains s ON s.id = p.canonical_strain_id
WHERE r.do_not_publish = 0 AND b.do_not_publish = 0 AND s.do_not_publish = 0
  AND coalesce(s.review_status, '') <> 'scanner_hold'
  AND (p.source_key IN (SELECT offer_key FROM requested)
       OR lower(trim(json_extract(p.raw_json, '$[2]'))) IN (SELECT title FROM requested))
`;

const normalize = value => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const present = value => typeof value === 'string' && value.trim() !== ''
  && !/^(?:unknown|n\/a|not specified|brand not confirmed|strain not specified)$/i.test(value.trim());
const brandKey = value => normalize(catalogModel.canonicalBrand(value));
const titleKey = value => String(value ?? '').trim().toLowerCase();
const variantKey = offer => [offer.source_id, offer.raw_source?.variant_id].find(present) || '';
const categoryKey = offer => present(offer.category) ? catalogModel.typeOf(offer) : '';
const fields = ['strain', 'brand', 'category', 'package_g'];
const missing = (offer, field) => field === 'package_g' ? offer.package_g == null : field === 'brand' ? isUnknownBrand(offer.brand) : !present(offer[field]);

function locator(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function sameRetailerVariant(offer, prior) {
  if (!offer.store_id || offer.store_id !== prior.store_id) return false;
  const url = locator(offer.url), priorUrl = locator(prior.url);
  if (!url || url.host !== priorUrl?.host) return false;
  const variant = variantKey(offer), priorVariant = variantKey(prior);
  if (variant && priorVariant) return variant === priorVariant;
  const isVariantPage = /\/v\/[^/]+\/?$/i.test(url.pathname) || /^\d+$/.test(url.searchParams.get('variant') ?? '');
  return isVariantPage && url.href === priorUrl.href;
}

function sameCatalogProduct(offer, prior) {
  if (isUnknownBrand(offer.brand) || !categoryKey(offer) || !present(offer.product_name)) return false;
  if (titleKey(offer.product_name) !== titleKey(prior.product_name)
      || brandKey(offer.brand) !== brandKey(prior.brand) || categoryKey(offer) !== categoryKey(prior)) return false;
  // A name without a package size can be used on several variants. Require
  // positive size evidence before matching across stores or different variants.
  const weight = explicitWeight(offer.raw_source?.weight_label, true);
  const titleWeight = explicitWeight(offer.raw_source?.title ?? offer.product_name);
  const grams = offer.package_g ?? weight.grams ?? titleWeight.grams;
  return !weight.ambiguous && !titleWeight.ambiguous && Number(grams) > 0
    && Math.abs(Number(grams) - Number(prior.package_g)) <= 0.025;
}

function compatible(offer, prior) {
  const count = catalogModel.packOf(offer).count;
  const priorCount = catalogModel.packOf(prior).count;
  return (!count || !priorCount || count === priorCount)
    && (!present(offer.category) || categoryKey(offer) === categoryKey(prior))
    && (missing(offer, 'package_g') || Math.abs(Number(offer.package_g) - Number(prior.package_g)) <= 0.025);
}

export function resolveSku(offer, known) {
  if (fields.every(field => !missing(offer, field))) return offer;
  const eligible = known.filter(({offer: prior, observedAt}) =>
    (!observedAt || observedAt <= offer.checked_at) && compatible(offer, prior));
  const exact = eligible.filter(({offer: prior}) => sameRetailerVariant(offer, prior));
  const matches = exact.length ? exact : eligible.filter(({offer: prior}) => sameCatalogProduct(offer, prior));
  const resolved = {...offer};
  const evidence = {};
  for (const field of fields) {
    if (!missing(offer, field)) continue;
    const values = new Map();
    for (const {offer: prior, key} of matches) {
      if (missing(prior, field)) continue;
      const value = field === 'package_g' ? Number(prior.package_g) : prior[field];
      const matchKey = field === 'brand' ? brandKey(value) : field === 'category' ? categoryKey(prior) : field === 'package_g' ? value : normalize(value);
      if (!values.has(matchKey)) values.set(matchKey, {value, key});
    }
    if (values.size !== 1) continue;
    const [{value, key}] = values.values();
    resolved[field] = value;
    evidence[field] = key;
  }
  return Object.keys(evidence).length ? {...resolved, sku_evidence: evidence} : offer;
}

export async function readSkuEvidence(db, rows) {
  const requested = rows.filter(offer => fields.some(field => missing(offer, field)));
  if (!requested.length) return [];
  const {results} = await db.prepare(priorSkuQuery).bind(JSON.stringify(requested)).all();
  return results.flatMap(row => {
    const offer = JSON.parse(row.offer_json);
    const {grams, reasons} = offerQuality(offer);
    if (!(grams > 0) || reasons.length || !categoryKey(offer)) return [];
    return [{key: row.evidence_key, observedAt: row.observed_at, offer: {...offer, package_g: grams}}];
  });
}
