import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeCatalog } from '../../src/live-catalog.js';
import model from '../../catalog-model.js';

test('Daily Grape and the R & D Farms deli listing use their existing master strains', () => {
  const brands = [{canonical_name: 'Trailhead Cannabis'}, {canonical_name: 'R & D Farms'}];
  const retailers = [{source_key: 'shop', display_name: 'The Flower Shop MN'},
    {source_key: 'deli', display_name: 'Holy Smokes'}];
  const offers = [
    {id: 'daily-grape', retailer_id: 'shop', retailer: 'The Flower Shop MN', brand: 'Trailhead Cannabis',
      product_name: 'Trailhead Cannabis - DAILY GRAPE Rosin- (Disposable)',
      menu_strain: 'DAILY GRAPE Rosin- (Disposable)', category: 'Vape', package_g: 0.5,
      price: 60, url: 'https://example.com/shop'},
    ...[1, 2, 3.5, 7, 14, 28].map((package_g, index) => ({
      id: 'black-maple-' + index, retailer_id: 'deli', retailer: 'Holy Smokes', brand: 'R & D Farms',
      product_name: 'Deli - R & D Pharm Black Maple Flower', menu_strain: 'Deli - R & D Pharm Black Maple',
      category: 'Flower', package_g, price: [15, 30, 50, 95, 185, 360][index], url: 'https://example.com/deli',
    })),
  ];
  const snapshot = {
    brands: brands.map(row => ({name: row.canonical_name})),
    retailers: retailers.map(row => ({id: row.source_key, name: row.display_name})),
    catalog: offers.map(row => ({...row, strain: row.product_name, master_strain: row.menu_strain})),
  };
  const strains = ['Daily Grape', 'Black Maple 22', ...new Set(offers.map(row => row.menu_strain))]
    .map(canonical_name => ({canonical_name}));
  const {catalog} = mergeCatalog(snapshot, {brands, retailers, strains, offers: [], masterCards: {}});
  assert.deepEqual(catalog, catalog.filter(row => row.master_identity));
  assert.deepEqual(catalog.map(row => [row.id, row.brand, row.package_g, row.price, row.url]),
    offers.map(row => [row.id, row.brand, row.package_g, row.price, row.url]));
  const [maple, grape] = model.groupOffers(catalog);
  assert.deepEqual([maple.strain, maple.offers.length, grape.strain, grape.offers.length],
    ['Black Maple 22', 6, 'Daily Grape', 1]);
  assert.equal(model.offerTypeLabel(grape.offers[0]), 'Pen · Rosin');
});
