import assert from 'node:assert/strict';
import test from 'node:test';
import {mergeCatalog} from '../../src/live-catalog.js';

const snapshot = {catalog: [], brands: [], retailers: []};
const entities = {retailers: [], brands: [], strains: [], offers: []};

test('retailer evidence is excluded from cultivar references without replacing research citations', () => {
  const original = {
    strain: 'Example Cultivar', source_url: 'https://breeder.example/strain', source: 'Breeder',
    parent1: 'Parent A', parent2: 'Parent B',
  };
  const marketUrl = 'https://www.thcminnesota.com./dispensary/example#:~:text=Example';
  const data = mergeCatalog({
    ...snapshot,
    strain_genetics: [original, {strain: 'Another Cultivar', source_url: marketUrl, source: 'Retailer'}],
    strain_profile_references: {'Example Cultivar': {url: original.source_url}, 'Another Cultivar': {url: marketUrl}},
  }, {
    ...entities,
    strains: [
      {canonical_name: 'Example Cultivar', reference_url: marketUrl, reference_name: 'Retailer'},
      {canonical_name: 'Another Cultivar', reference_url: 'https://store.dispensary.shop/rec/products/example'},
    ],
  });
  assert.deepEqual(data.strain_genetics, [original, {strain: 'Another Cultivar'}]);
  assert.deepEqual(data.strain_profile_references, {'Example Cultivar': {url: original.source_url}});
});

test('genetics claims stay attached to the source that supplied them', () => {
  const original = {
    strain: 'Example Cultivar', source_url: 'https://breeder.example/strain', source: 'Breeder',
    parent1: 'Parent A', parent2: 'Parent B',
  };
  const reference = 'https://research.example/strain';
  const data = mergeCatalog({...snapshot, strain_genetics: [original]}, {
    ...entities, strains: [{canonical_name: original.strain, reference_url: reference, flowering_time: '9 weeks'}],
  });
  assert.deepEqual(data.strain_genetics, [
    original,
    {strain: original.strain, source_url: reference, source: 'research.example', flowering_time: '9 weeks'},
  ]);
});

const url = 'https://retailer.example/products/example';
const base = {
  id: 'baseline', retailer_id: 'store-1', retailer: 'Store', brand: 'Example', strain: 'Original',
  product_name: 'Original', package_g: 2.5, category: 'Preroll', url,
  checked_at: '2026-12-02T18:00:00Z', price: 20, source_method: 'verified_detail',
  observation_source_url: 'https://retailer.example/old-menu', source_reference: 'Old detail evidence',
};
const observed = {
  observed_at: '2026-12-02T18:01:00+00:00', price_cents: 1800, source_url: url,
  public_json: JSON.stringify({
    id: 'scanner', store_id: 'store-1', retailer: 'Store', brand: 'Reviewed Brand',
    strain: 'Reviewed Cultivar', master_strain: 'Reviewed Cultivar', product_name: 'Approved listing',
    raw_scanned_product_name: 'Unparsed title', category: 'Preroll', package_g: 2.5, pack_count: 5,
    reviewed_identity: true, source_method: 'menu_card', price_selection: 'advertised',
  }),
};

test('refreshes price provenance together and carries reviewed listing fields', () => {
  const {catalog: [listing]} = mergeCatalog({...snapshot, catalog: [base]}, {...entities, offers: [observed]});
  assert.equal(listing.id, base.id);
  assert.equal(listing.checked_at, observed.observed_at);
  assert.equal(listing.price, 18);
  assert.equal(listing.analytics_price, 18);
  assert.equal(listing.source_method, 'menu_card');
  assert.equal(listing.source_reference, undefined);
  assert.equal(listing.observation_source_url, url);
  assert.equal(listing.price_selection, 'advertised');
  assert.equal(listing.reviewed_identity, true);
  assert.equal(listing.master_strain, 'Reviewed Cultivar');
  assert.equal(listing.pack_count, 5);
  assert.equal(listing.raw_scanned_product_name, 'Unparsed title');
});

test('equal or older observations preserve the current price evidence', () => {
  for (const observed_at of ['2026-12-02T18:00:00+00:00', '2026-12-02T17:59:00+00:00']) {
    const {catalog: [listing]} = mergeCatalog({...snapshot, catalog: [base]}, {
      ...entities, offers: [{...observed, observed_at}],
    });
    assert.equal(listing.price, base.price);
    assert.equal(listing.source_method, base.source_method);
    assert.equal(listing.observation_source_url, base.observation_source_url);
  }
});

test('scanner-only reviewed listings carry explicit pack and identity', () => {
  const {catalog: [listing]} = mergeCatalog(snapshot, {...entities, offers: [observed]});
  assert.equal(listing.id, 'scanner');
  assert.equal(listing.reviewed_identity, true);
  assert.equal(listing.master_strain, 'Reviewed Cultivar');
  assert.equal(listing.pack_count, 5);
});
