import { publicationKey } from './catalog-publication.js';
import { liveCatalog } from './live-catalog.js';

const insertCard = {
  strain: `INSERT INTO strains (canonical_name, review_status, raw_json)
    SELECT ?1, 'needs_review', ?2 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_entity_deletions WHERE entity_type = 'strain' AND entity_key = ?1
    ) ON CONFLICT(canonical_name) DO NOTHING`,
  brand: `INSERT INTO brands (canonical_name, research_status, raw_json)
    SELECT ?1, 'needs_review', ?2 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_entity_deletions WHERE entity_type = 'brand' AND entity_key = ?1
    ) ON CONFLICT(canonical_name) DO NOTHING`,
};

const named = value => typeof value === 'string' && value.trim().length >= 2 && value.length <= 80
  && /\p{L}/u.test(value) && !/[<>\r\n\t]/.test(value)
  && !/^(?:co\.?|company|llc\.?|inc\.?|no brand|unknown(?: brand| strain)?|unbranded|n\/a)$/i.test(value.trim());

const queueUnidentified = `INSERT INTO review_queue (entity_type, entity_key, reason, payload_json)
  SELECT 'listing_identity', ?1, 'master_card_unidentified', ?2 WHERE NOT EXISTS (
    SELECT 1 FROM review_queue WHERE entity_type = 'listing_identity' AND entity_key = ?1
      AND reason = 'master_card_unidentified'
  )`;

export async function reconcileMasterCards(request, env, {dryRun = false} = {}) {
  const db = env.CATALOG_DB;
  const {results: deletions} = await db.prepare(
    "SELECT entity_type, entity_key, aliases FROM catalog_entity_deletions WHERE entity_type IN ('strain', 'brand')",
  ).all();
  const deleted = new Set(deletions.flatMap(row =>
    [row.entity_key, ...String(row.aliases ?? '').split(/[,;|\n]/)].filter(Boolean)
      .map(name => row.entity_type + ':' + publicationKey(name))));
  const candidates = new Map();
  const unidentified = new Map();
  let missingRetailer = 0, unidentifiedStrain = 0, unidentifiedBrand = 0;
  const response = await liveCatalog(new Request(new URL('/data/catalog.json', request.url)), env, {
    masterCards: true,
    missing({offer, retailer, strain, brand, strainName, brandName}) {
      const missingFields = [];
      if (!retailer) {
        missingRetailer++;
        missingFields.push('retailer');
      }
      if (!strain && !named(strainName)) {
        unidentifiedStrain++;
        missingFields.push('strain');
      }
      if (!brand && !named(brandName)) {
        unidentifiedBrand++;
        missingFields.push('brand');
      }
      if (missingFields.length && offer.id) {
        unidentified.set(String(offer.id), JSON.stringify({missing: missingFields, url: offer.url,
          retailer: offer.retailer, product_name: offer.product_name, strain: strainName, brand: brandName}));
      }
      if (!retailer) return;
      for (const [type, name, current] of [['strain', strainName, strain], ['brand', brandName, brand]]) {
        if (current || !named(name)) continue;
        const key = type + ':' + publicationKey(name);
        if (deleted.has(key) || candidates.has(key)) continue;
        candidates.set(key, {
          type, name,
          evidence: JSON.stringify({source: 'scanner', name, url: offer.url,
            retailer: offer.retailer, product_name: offer.product_name, checked_at: offer.checked_at}),
        });
      }
    },
  });
  if (!response.ok) return response;
  const cards = [...candidates.values()];
  let created = 0;
  if (!dryRun) {
    for (let offset = 0; offset < cards.length; offset += 40) {
      const results = await db.batch(cards.slice(offset, offset + 40)
        .map(({type, name, evidence}) => db.prepare(insertCard[type]).bind(name, evidence)));
      created += results.reduce((count, result) => count + result.meta.changes, 0);
    }
    const reviews = [...unidentified];
    for (let offset = 0; offset < reviews.length; offset += 40) {
      await db.batch(reviews.slice(offset, offset + 40)
        .map(([id, evidence]) => db.prepare(queueUnidentified).bind(id, evidence)));
    }
  }
  return Response.json({
    created, strain_candidates: cards.filter(card => card.type === 'strain').length,
    brand_candidates: cards.filter(card => card.type === 'brand').length,
    missing_retailer: missingRetailer, unidentified_strain: unidentifiedStrain, unidentified_brand: unidentifiedBrand,
    listings_needing_identity_review: unidentified.size,
  });
}
