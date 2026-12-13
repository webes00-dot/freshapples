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
  const historic = sourceRows.find(row => row.id === 'thc-mn-41eed217d91ae68f3b');
  assert.ok(historic?.source_product_id, 'The retired DNA Apple Fritter offer must have a source product ID');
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

test('a reviewed package survives on a shared category URL and matches later scans', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../../data/site-data.json', import.meta.url), 'utf8'));
  const sourcePage = 'https://lacanna.co/stores/la-canna/products/pre-rolls';
  const categoryOffers = snapshot.catalog.filter(row => row.url === sourcePage && row.package_g === 1);
  const blockParty = categoryOffers.find(row => row.id === 'lacanna-4295753640');
  const first = categoryOffers[0];
  assert.notEqual(first.id, blockParty.id);
  const freshObservation = {
    ...blockParty, id: 'new-scan-of-category-offer', store_id: blockParty.retailer_id,
    source_id: blockParty.source_product_id, source_product_id: undefined,
  };
  const {catalog} = mergeCatalog({...snapshot, catalog: categoryOffers}, {
    retailers: [], brands: [], strains: [], offers: [{
      public_json: JSON.stringify(freshObservation),
      source_url: sourcePage, price_cents: 1500, observed_at: '2026-12-04T17:00:00Z',
    }],
  });
  assert.deepEqual(catalog.map(row => row.id), [first.id, blockParty.id]);
  assert.deepEqual([catalog[1].category, catalog[1].package_g, catalog[1].price], ['Preroll', 1, 15]);
  assert.equal(catalog[1].checked_at, '2026-12-04T17:00:00Z');
});
