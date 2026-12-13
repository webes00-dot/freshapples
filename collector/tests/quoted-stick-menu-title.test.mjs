import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeCatalog } from '../../src/live-catalog.js';

test('quoted Little Stick pre-rolls use the original cultivar master records', () => {
  const cases = [
    ['"Little Stick"', 'Double Sour Grape'],
    ['“Little Stick”', 'Mimosa Ice'],
    ['"Little Stick"', 'Valley Frost'],
  ];
  const brands = [{canonical_name: 'Verist Fields'}];
  const retailers = [{source_key: 'store-a', display_name: 'Example Dispensary'}];
  const strains = cases.flatMap(([prefix, name]) => [
    {canonical_name: prefix + ' ' + name}, {canonical_name: name},
  ]);
  const snapshot = {
    brands: [{name: 'Verist Fields'}],
    retailers: [{id: 'store-a', name: 'Example Dispensary'}],
    catalog: cases.map(([prefix, name], index) => {
      const oldHeading = prefix + ' ' + name;
      const title = oldHeading + ' .35g 5pk';
      return {id: String(index), retailer_id: 'store-a', retailer: 'Example Dispensary',
        brand: 'Verist Fields', strain: title, product_name: title, master_strain: oldHeading,
        menu_strain: oldHeading, category: 'Preroll', package_g: 1.75, price: 25,
        url: 'https://example.com/shop'};
    }),
  };
  const {catalog} = mergeCatalog(snapshot, {brands, retailers, strains, offers: [], masterCards: {}});
  assert.deepEqual(catalog.map(row => [
    row.master_strain, row.master_identity, row.brand, row.category, row.package_g, row.price, row.url,
  ]), cases.map(([, name]) => [name, true, 'Verist Fields', 'Preroll', 1.75, 25, 'https://example.com/shop']));
});
