import assert from 'node:assert/strict';
import test from 'node:test';
import {mergeCatalog} from '../../src/live-catalog.js';
import {retailerClosure, withRetailerClosure} from '../../src/retailer-closures.js';

const closedIds = ['RESEARCH-PRICED-125', 'MICRO-L25-001206-01-AUR'];
const thirdParty = 'https://www.twincitycannabis.com/dispensaries/fullmelt-factory/menu?source=archive';

test('recognizes both Maple Grove identities and their third-party listings', () => {
  for (const id of closedIds) assert.ok(retailerClosure({store_id: id.toLowerCase()}));
  assert.ok(retailerClosure({url: thirdParty, store_id: 'unknown-feed-id'}));
  assert.ok(retailerClosure({retailer: 'Fullmelt Factory', city: 'Maple Grove'}));
  assert.equal(retailerClosure({retailer: 'Splitrock', city: 'Champlin', brand: 'Fullmelt Factory'}), null);
  assert.equal(retailerClosure({retailer: 'Fullmelt Factory', city: 'Champlin'}), null);
  assert.equal(retailerClosure({url: 'https://twincitycannabis.com/dispensaries/fullmelt-factory-other/'}), null);
  assert.equal(retailerClosure({url: 'https://fullmeltfactory.com/champlin/menu'}), null);
});

test('labels the closed directory location and excludes archived and scanned listings', () => {
  const directory = closedIds.map(id => ({id, name: 'Fullmelt Factory', menu_url: 'https://www.fullmeltfactory.com/'}));
  assert.deepEqual(directory.map(row => withRetailerClosure(row).closed_location_alias), [true, false]);

  const offer = {id: 'test-offer', retailer_id: 'new-aggregator-id', url: thirdParty};
  const scannerOffer = (id, source_url) => ({
    source_url, price_cents: 1000, observed_at: '2026-12-03T15:00:00+00:00',
    public_json: JSON.stringify({id, store_id: 'other', retailer: 'Other', product_name: 'Example', brand: 'Fullmelt Factory'}),
  });
  const result = mergeCatalog({catalog: [offer], brands: [], retailers: directory}, {
    brands: [], strains: [], retailers: [],
    offers: [scannerOffer('closed', thirdParty), scannerOffer('open', 'https://example.org/product/open')],
  });
  assert.deepEqual(result.catalog.map(row => row.id), ['open']);
  assert.ok(result.retailers.every(row => row.status === 'closed' && row.menu_url === ''));
});
