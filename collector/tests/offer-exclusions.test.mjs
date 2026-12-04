import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {mergeCatalog} from '../../src/live-catalog.js';
import exclusions from '../../config/offer-exclusions.json' with {type: 'json'};

test('retire exact misleading historical offers without hiding newer or unrelated products', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../../data/site-data.json', import.meta.url), 'utf8'));
  const excludedIds = new Set(exclusions.map(row => row.offerId));
  const sourceRows = snapshot.catalog.filter(row => excludedIds.has(row.id));
  assert.equal(sourceRows.length, exclusions.length);
  const replacement = snapshot.catalog.find(row => row.id === 'lacanna-4295753640');
  const sameDnaMenu = snapshot.catalog.find(row => row.id === 'thc-mn-a6b55ea65d979d105e');
  assert.ok(sameDnaMenu);
  const historic = sourceRows[0];
  const laterVerifiedProduct = {
    ...historic, id: 'new-first-party-observation', source_product_id: 'verified-separate-product',
    category: 'Preroll', package_g: 1, product_name: historic.strain + ' 1g Preroll',
    url: 'https://example.test/products/apple-fritter-1g',
  };
  const scannerReplay = {
    ...historic, id: 'scanner-replay-of-retired-product', store_id: historic.retailer_id,
    source_id: historic.source_product_id, source_product_id: undefined,
  };
  const otherRetailer = {
    ...historic, id: 'unrelated-retailer-offer', retailer_id: 'OTHER',
  };
  const input = {...snapshot, catalog: [...sourceRows, replacement, sameDnaMenu, otherRetailer]};
  const {catalog} = mergeCatalog(input, {retailers: [], brands: [], strains: [], offers: [
    {public_json: JSON.stringify(scannerReplay), source_url: historic.url, price_cents: 1500},
    {public_json: JSON.stringify({...laterVerifiedProduct, store_id: historic.retailer_id}),
      source_url: laterVerifiedProduct.url, price_cents: 1500},
  ]});
  assert.deepEqual(catalog.map(row => row.id),
    [replacement.id, sameDnaMenu.id, otherRetailer.id, laterVerifiedProduct.id]);
  assert.equal(catalog[0].category, 'Preroll');
  assert.equal(catalog[0].package_g, 1);
  assert.equal(catalog[0].price, 15);
});
