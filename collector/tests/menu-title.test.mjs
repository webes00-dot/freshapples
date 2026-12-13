import assert from 'node:assert/strict';
import test from 'node:test';
import model from '../../catalog-model.js';
import {flowerShopHeading, flowerShopRetailer, menuIdentityResolver} from '../../src/menu-title.js';
import {mergeCatalog} from '../../src/live-catalog.js';
import reviewedMenuIdentities from '../config/reviewed_menu_identities.json' with { type: 'json' };

const directory = [
  {name: 'Campfire Cannabis', aliases: []},
  {name: 'Float Cannabis', aliases: ['Float']},
  {name: 'Verist Fields', aliases: ['Mr. Birch', 'Big Dog', 'Big Dogs', 'Verist']},
  {name: 'Redwood County Weed Management', aliases: ['RCWM']},
  {name: 'Unbound', aliases: []},
  {name: 'FLÖR', aliases: ['HMP LLC']},
  {name: 'Purple Prince', aliases: []},
  {name: 'Lakeside Cannabis', aliases: []},
];
const canonical = ['Runtz', 'Fight Club', 'Mac V2', 'Royal Oasis', 'Apple Fritter', 'Cake Mix',
  'Uptown Tart', 'Mac Stomper', "Mike's Strawberry Lemonade", 'Cap Junky', 'Platinum Jesus'];
const resolve = menuIdentityResolver(directory, label => {
  const match = canonical.find(name => name.toLowerCase() === String(label ?? '').toLowerCase());
  return match ? {canonical_name: match} : undefined;
}, model.enriched);

test('Northpark mini preroll pack belongs to the existing Fog Dog master', () => {
  const product_name = 'Northpark Cannabis Co. Fog Dog 10pk Mini Prerolls | 3.5gm';
  const url = 'https://greenapplecannabis.dispensary.shop/rec/preroll/pdp/fog-dog-10pk-mini-prerolls/v/2f909e6c-031d-4254-852a-37466ef3bdc1';
  const store = {id: 1, license_id: 'store', display_name: 'Green Apple'};
  const {catalog} = mergeCatalog({catalog: [{
    id: 'fog-dog-mini', retailer_id: 'store', retailer: 'Green Apple', url, product_name,
    strain: 'Fog Dog 10pk Mini', brand: 'Northpark Cannabis', category: 'Preroll', package_g: 3.5, price: 24,
  }], brands: [{name: 'Northpark Cannabis'}], retailers: []}, {
    offers: [], brands: [{canonical_name: 'Northpark Cannabis'}], retailers: [store],
    strains: [{canonical_name: 'Fog Dog'}], masterCards: {},
  });
  const [group] = model.groupOffers(catalog);
  const [offer] = group.offers;
  assert.deepEqual([group.strain, offer.pack.count, offer.package_g, offer.price, offer.product_name, offer.url],
    ['Fog Dog', 10, 3.5, 24, product_name, url]);
  assert.equal(model.canonicalListingHeading('Fog Dog 10pk Mini', 'Flower'), 'Fog Dog 10pk Mini');
});

test('Flower Shop multipacks share the Cherry Lady Slipper master and retain their offer details', () => {
  const rows = [
    ['CHERRY LADY SLIPPER (0.5g 5pk)', 'CHERRY LADY SLIPPER (0.5g', 2.5, 35],
    ['Trailhead Cannabis - CHERRY LADY SLIPPER Day Hike - 5pk', 'CHERRY LADY SLIPPER Day Hike', 3.5, 35],
    ['Cherry Lady Slipper', 'Cherry Lady Slipper', 1, 16],
  ];
  const brand = 'Trailhead Cannabis';
  const url = 'https://flowershopdispo.com/';
  const offers = rows.map(([product_name, , package_g, price], index) => ({
    offer_key: 'scanner:' + index, retailer_key: flowerShopRetailer, observed_at: '2026-12-13T17:03:10Z',
    source_url: url, price_cents: price * 100,
    public_json: JSON.stringify({
      id: String(index), store_id: flowerShopRetailer, product_name, category: 'Preroll',
      brand: 'Trailhead Cannabis Co.', observed_brand: 'Trailhead Cannabis Co.', package_g,
    }),
  }));
  const {catalog} = mergeCatalog({catalog: [], retailers: [], brands: []}, {
    retailers: [{id: 235, license_id: flowerShopRetailer, display_name: 'The Flower Shop MN'}],
    brands: [{canonical_name: brand, aliases: 'Trailhead Cannabis Co.'}],
    strains: [{canonical_name: 'Cherry Lady Slipper'}, ...rows.slice(0, 2).map(([, canonical_name]) => ({canonical_name}))],
    offers, masterCards: {},
  });
  const groups = model.groupOffers(catalog);
  assert.deepEqual(groups.map(group => group.strain), ['Cherry Lady Slipper']);
  assert.deepEqual(catalog.map(o => [o.product_name, o.package_g, o.price, o.url]),
    rows.map(([title, , weight, price]) => [title, weight, price, url]));
});

test('Flower Shop strips menu packaging and stock labels from strain headings', () => {
  const headings = [
    ['FOG DOG (Bulk)', false, 'FOG DOG'],
    ['- BANANACONDA - Bulk', false, 'BANANACONDA'],
    ['"Little Stick"&#xA0;Platinum Jesus&#x20;', true, 'Platinum Jesus'],
    ['SUMMER LEMONS - Pre Pack', false, 'SUMMER LEMONS'],
    ['E - Cap Junky', false, 'Cap Junky'],
    ['Fog Dog - 10pk mini', true, 'Fog Dog'],
    ['Frisian Dew Auto', false, 'Frisian Dew'],
    ['GOVERNMENT OASIS **SHAKE** (Bulk)', false, 'GOVERNMENT OASIS'],
    ['Autopilot', false, 'Autopilot'],
  ];
  for (const [raw, preroll, expected] of headings) assert.equal(flowerShopHeading(raw, preroll), expected, raw);
  for (const name of ['Face Fat', 'Fat Face', 'Fat Face Resin', 'Pines - Fat Face']) {
    assert.equal(model.canonicalListingHeading(name), 'Face Fat');
  }
  assert.equal(model.canonicalListingHeading('Fruit Junkie'), 'Fruit Junky');
});

test('archived Flower Shop offers use the Luverne master while retaining their source title and price', () => {
  const title = 'Terpville - SUMMER LEMONS - Pre Pack';
  const store = {id: 235, license_id: flowerShopRetailer, source_key: flowerShopRetailer,
    display_name: 'The Flower Shop MN', address: '706 S Kniss Avenue Luverne MN 56156'};
  const {catalog, retailers} = mergeCatalog({
    catalog: [{id: 'legacy', retailer_id: 'RESEARCH-PRICED-128', retailer: 'The Flower Shop MN — Luverne',
      strain: 'SUMMER LEMONS - Pre Pack', product_name: title, brand: 'Terpville', category: 'Flower',
      package_g: 3.5, price: 39, url: 'https://example.com/product'}],
    brands: [{name: 'Terpville'}],
    retailers: [{id: 'RESEARCH-PRICED-128', name: 'The Flower Shop MN — Luverne'}, {id: flowerShopRetailer, name: store.display_name}],
  }, {retailers: [store], brands: [{canonical_name: 'Terpville'}], strains: [{canonical_name: 'Summer Lemons'}], offers: [], masterCards: {}});
  assert.deepEqual(retailers.map(row => row.id), [flowerShopRetailer]);
  assert.deepEqual(catalog.map(row => [row.retailer_id, row.master_strain, row.product_name, row.price, row.package_g]),
    [[flowerShopRetailer, 'Summer Lemons', title, 39, 3.5]]);
});
const cases = [
  ['OFFER BUY 2 Mr. Birch Platinum Jesus', 'OFFER BUY 2 Mr. Birch Platinum Jesus', 'Verist Fields', 'Preroll', 1.75, 'Platinum Jesus', 'Verist Fields'],
  ['BUY 3 Mr. Birch Platinum Jesus', 'BUY 3 Mr. Birch Platinum Jesus', 'Verist Fields', 'Preroll', 1.75, 'Platinum Jesus', 'Verist Fields'],
  ['Campfire Cannabis Runtz | 3.5g | 19.40%', 'Runtz | 3.5g | 19.40%', 'Campfire Cannabis', 'Flower', 3.5, 'Runtz', 'Campfire Cannabis'],
  ['Campfire Cannabis Fight Club | 3.5g | 20.32%', 'Fight Club | 3.5g | 20.32%', 'Campfire Cannabis', 'Flower', 3.5, 'Fight Club', 'Campfire Cannabis'],
  ...['Cap Junky', 'Mac Stomper', "Mike's Strawberry Lemonade"].map(strain =>
    ['Float Cannabis Co. Float | ' + strain + ' | .75g Pre-Loaded Chillum', '.75g Pre-Loaded Chillum', 'Float Cannabis', 'Flower', .75, strain, 'Float Cannabis']),
  ...['Apple Fritter', 'Cake Mix'].map(strain => ['Redwood County Weed Management ' + strain + ' RCWM 3.5',
    strain + ' RCWM 3.5', 'Redwood County Weed Management', 'Flower', 3.5, strain, 'Redwood County Weed Management']),
  ['Mr. Birch Big Stick Uptown Tart', 'Mr. Birch Big Stick Uptown Tart', 'Verist Fields', 'Preroll', 1, 'Uptown Tart', 'Verist Fields'],
  ['Flor Flor | Royal Girl Scout Cookies | Live Resin | 1g Cartridge | Indica', 'Live Resin', 'FLÖR', 'Vape', 1, 'Royal Girl Scout Cookies', 'FLÖR'],
  ['Unbound Mac V2 5pck #1', 'Mac V2 5pck #1', 'Unbound', 'Flower', 2.5, 'Mac V2', 'Unbound'],
  ['Green Cross Corp Royal Oasis Purple Prince', 'Royal Oasis Purple Prince', 'Green Cross Corp', 'Flower', 3.5, 'Royal Oasis', 'Purple Prince'],
  ['OFFER CONDITIONS APPLY Green Cross Corp Royal Oasis Purple Prince', 'OFFER CONDITIONS APPLY Green Cross Corp Royal Oasis Purple Prince',
    'Green Cross Corp', 'Flower', 3.5, 'Royal Oasis', 'Purple Prince'],
  ['Lakeside Cannabis Co. - 3.5g Flower - Tropical Funk (H)', 'Lakeside Cannabis Co. - 3.5g Flower - Tropical Funk (H)',
    '', 'Flower', 3.5, 'Tropical Funk', 'Lakeside Cannabis'],
];

for (const [title, rawStrain, maker, category, package_g, strain, brand] of cases) {
  test(title, () => {
    const result = resolve({product_name: title, strain: rawStrain, brand: maker, category, package_g});
    assert.deepEqual(result, {strain, brand});
  });
}

test('Legacy flower keeps its linked offer when the brand directory includes the full company name', () => {
  const url = 'https://legacycannabismn.com/minneapolis/brand/lakeside-cannabis-co-3-5g-flower-tropical-funk-h';
  const title = 'Lakeside Cannabis Co. - 3.5g Flower - Tropical Funk (H)';
  const offer = {id: 'legacy-flower', retailer: 'Legacy Cannabis Minneapolis', url, product_name: title,
    strain: title, brand: '', category: 'Flower', package_g: 3.5, price: 48};
  const {catalog} = mergeCatalog({brands: [{name: 'Lakeside Cannabis', aliases: ['Lakeside Cannabis Co.']}],
    catalog: [offer], retailers: []}, {brands: [], retailers: [], strains: [], offers: []});
  const [published] = catalog.map(model.enriched);
  assert.deepEqual([published.displayStrain, published.displayBrand, model.menuStrainType(published.product_name)],
    ['Tropical Funk', 'Lakeside Cannabis', 'Hybrid']);
  assert.deepEqual([published.url, published.category, published.package_g, published.price], [url, 'Flower', 3.5, 48]);
});

test('published scanner offers preserve categories and package weights while cleaning menu labels', () => {
  const brands = [
    ...directory, {name: 'Northpark Cannabis', aliases: ['Northpark', 'North Park']},
    {name: 'Potcorn', aliases: ['Pot Corn']}, {name: 'Marawanna', aliases: []},
    {name: 'Good Greens', aliases: ['Good Green']}, {name: 'Minny Grown', aliases: ['MinnyGrown']},
  ];
  const fixtures = [
    ['Pot Corn Potcorn- Gummibears 1/8', 'Potcorn', 'Flower', 3.5, 'Gummibears', 'Potcorn'],
    ['North Park Fog Dog 1/8', 'Northpark', 'Flower', 3.5, 'Fog Dog', 'Northpark Cannabis'],
    ['North Park Fog Dog 1/4', 'Northpark', 'Flower', 7, 'Fog Dog', 'Northpark Cannabis'],
    ['North Park Turtle Taffy 1/8th', 'Northpark', 'Flower', 3.5, 'Turtle Taffy', 'Northpark Cannabis'],
    ['Marawanna Tropic Fresca- Live Rosin', '', 'Concentrate', 0.5, 'Tropic Fresa', 'Marawanna', 'Live Rosin', 'Concentrates'],
    ['leaf line Good Green | Hybrid | 1g | 2 ct', 'Good Greens', 'Preroll', 1, 'Strain not specified', 'Leaf Line'],
    ['leaf line Good Green | Hybrid | 1g | 2 ct', 'leaf line', 'Preroll', 1, 'Strain not specified', 'Leaf Line', undefined, 'Preroll', 'leaf line'],
    ['ORANGEADE DELI STYLE FLOWER - UNBOUND', 'Unbound', 'Flower', 0.5, 'Orangeade', 'Unbound', 'Deli Style'],
    ['Minnygrown Minnygrown- BumperOG', 'Minny Grown', 'Flower', 3.5, 'Bumper OG', 'Minny Grown'],
    ['Little Stick by Verist Fields Double Sour Grape - 0.35g pre-roll - 5 pack', 'Verist Fields', 'Preroll', 1.75, 'Double Sour Grape', 'Verist Fields'],
    ['Little Stick by Verist Fields Platinum Jesus - 0.35g pre-roll - 5 pack', 'Verist Fields', 'Preroll', 1.75, 'Platinum Jesus', 'Verist Fields'],
    ['Verist Fields Platinum Jesus 5x0.35g(5pk)', 'Verist Fields', 'Preroll', 1.75, 'Platinum Jesus', 'Verist Fields'],
    ['Verist Fields Valley Frost 0.35g × 5', 'Verist Fields', 'Preroll', 1.75, 'Valley Frost', 'Verist Fields'],
    ['Verist Fields Double Sour Grape Little Stix- Verist', '', 'Preroll', 1.75, 'Double Sour Grape', 'Verist Fields'],
    ['OFFER CONDITIONS APPLY Verist Fields Valley Frost Little Sticks- Verist', 'Verist Fields', 'Preroll', 1.75, 'Valley Frost', 'Verist Fields'],
    ['OFFER CONDITIONS APPLY North Park Fog Dog- MinniRolls 10 pack', 'Northpark', 'Preroll', 3.5, 'Fog Dog', 'Northpark Cannabis'],
  ];
  const rows = fixtures.map(([product_name, brand, category, package_g, , , , , observed_brand], i) => ({
    public_json: JSON.stringify({product_name, brand, category, package_g, observed_brand,
      strain: product_name.startsWith('ORANGEADE') ? 'Orangeade' : product_name,
      store_id: 'store', retailer: 'Retailer', id: String(i)}),
    source_url: `https://example.com/products/offer-${i}`, price_cents: 2000,
  }));
  const {catalog, brands: publishedBrands} = mergeCatalog({brands, catalog: [], retailers: [], strain_profile_references: {'Bumper OG': {}}},
    {brands: [], strains: [], retailers: [], offers: rows});
  const northpark = publishedBrands.find(brand => brand.name === 'Northpark Cannabis');
  assert.ok(northpark.aliases.includes('Northpark'));
  assert.equal(model.canonicalBrand('Northpark'), northpark.name);
  catalog.forEach((entry, i) => {
    const [title, , category, grams, strain, brand, variant, type = category] = fixtures[i];
    const offer = model.enriched(entry);
    assert.deepEqual([offer.product_name, offer.displayStrain, offer.displayBrand,
      offer.displayType, offer.package_g, offer.product_variant], [title, strain, brand, type, grams, variant]);
  });
  const groups = model.groupOffers(catalog);
  assert.ok(!groups.some(group => /leaf line|strain not specified/i.test(group.strain)));
  assert.deepEqual(groups.filter(group => group.strain.startsWith('Platinum Jesus')).map(group => group.strain), ['Platinum Jesus']);
  const kodjos = model.enriched(catalog.find(offer => offer.product_name.includes('5x0.35g(5pk)')));
  assert.deepEqual([kodjos.pack.count, kodjos.pack.per, kodjos.pack.total], [5, 0.35, 1.75]);
});

test('the confirmed Good Green listing separates Hybrid from its parent company', () => {
  const [host, variant] = Object.keys(reviewedMenuIdentities)[0].split('/');
  const url = `https://${host}/rec/preroll/pdp/updated-listing-slug/v/${variant}`;
  const productName = 'leaf line Good Green | Hybrid | 1g | 2 ct';
  const raw = {id: 'older', store_id: 'store', retailer: 'BlooMN', product_name: productName,
    strain: productName, brand: 'leaf line', observed_brand: 'leaf line', category: 'Preroll', package_g: 1};
  const {catalog} = mergeCatalog({brands: [], catalog: [], retailers: []}, {
    brands: [{canonical_name: 'Good Greens', aliases: 'Good Green'}], retailers: [], strains: [], offers: [
      {public_json: JSON.stringify(raw), source_url: url, price_cents: 1700},
      {public_json: JSON.stringify({...raw, id: 'other'}), source_url: url + '-other', price_cents: 1700},
    ],
  });
  const [confirmed, other] = catalog.map(model.enriched);
  assert.deepEqual([confirmed.displayStrain, confirmed.displayBrand, confirmed.strain_type,
    confirmed.parent_company, confirmed.displayType, confirmed.pack.total, confirmed.pack.count, confirmed.price,
    confirmed.product_name], ['Hybrid', 'Good Greens', 'Hybrid', 'Leafline', 'Preroll', 1, 2, 17, productName]);
  assert.equal(model.groupOffers([confirmed])[0].strain, 'Hybrid');
  assert.equal(confirmed.brand_family, 'Good Greens');
  assert.equal(other.reviewed_identity, undefined);
});

test('Twin Cities Cannabis Green Diesel listing uses cultivar, not package label', () => {
  const url = 'https://twincitiescannabis.dispensary.shop/rec/flower/pdp/pouch-3.5g-green-diesel/v/111fe423-c359-47e1-b728-71ba093fb4a7';
  const offer = model.enriched({url, retailer: 'Twin Cities Cannabis', product_name: 'Pouch',
    strain: 'Pouch', category: 'Flower', package_g: 3.5, price: 28});
  assert.equal(offer.displayStrain, 'Green Diesel');
  assert.equal(offer.displayType, 'Flower');
  assert.equal(offer.pack.total, 3.5);
});

test('menu title metadata does not create duplicate or unnamed strain cards', () => {
  const snapshot = {
    brands: [{name: '&Shine'}, {name: 'Dizgo Collective', aliases: ['Dizgo']}, {name: 'Float Cannabis', aliases: ['Float']}],
    retailers: [],
    strain_genetics: [{strain: 'OMG'}, {strain: "L'Orange"}, {strain: 'Orion'}, {strain: 'Glitter Bomb'}],
    strain_profile_references: {'Top Gun': {}},
  };
  const fixtures = [
    ['OMG (21.8%) Hybrid', 'OMG', '&Shine', .75],
    ["L'ORANGE (18.7%) Sativa", "L'Orange", '&Shine', .75],
    ['ORION (18.2) Hybrid', 'Orion', 'Dizgo Collective', 1],
    ['Top Gun - 1g Total (3-pack)', 'Top Gun', 'Dizgo Collective', 1, 3],
    ['1x1g Pre Rolls Glitter Bomb', 'Glitter Bomb', 'Float Cannabis', 1],
    ['.5g x 5', 'Strain not specified', 'Float Cannabis', 2.5, 5],
    ['.5g x 5', 'Glitter Bomb', 'Float Cannabis', 2.5, 5, 'Glitter Bomb | .5g x 5'],
    ['&Shine OMG (21.8%) Hybrid Pre-Roll', 'OMG', '&Shine', .75],
    ["&Shine L'ORANGE (18.7%) Sativa Pre-Roll", "L'Orange", '&Shine', .75],
    ['Dizgo ORION (18.2) Hybrid Pre-Roll 3-Pack', 'Orion', 'Dizgo Collective', 1, 3],
    ['Float Cannabis Co. Float | Glitter Bomb | .5g x 5 pre-roll', 'Glitter Bomb', 'Float Cannabis', 2.5, 5],
    ['Example #18 (F2)', 'Example #18 (F2)', 'Float Cannabis', 1],
  ];
  snapshot.catalog = fixtures.map(([product_name, , brand, package_g, , raw_scanned_product_name], i) => ({
    product_name, strain: product_name, brand, package_g, raw_scanned_product_name,
    master_strain: i === 0 || i === 3 ? product_name : undefined,
    category: 'Preroll', retailer: 'Retailer', price: 14 + i, url: `https://example.com/products/item-${i}`,
  }));
  snapshot.catalog.push({
    product_name: 'OMG', strain: 'OMG', brand: '&Shine', package_g: 3.5,
    category: 'Flower', retailer: 'Retailer', price: 30,
  });
  const {catalog} = mergeCatalog(snapshot, {brands: [], strains: [], retailers: [], offers: []});
  fixtures.forEach(([title, strain, brand, weight, count = null], i) => {
    const offer = model.enriched(catalog[i]);
    assert.deepEqual([offer.product_name, offer.displayStrain, offer.displayBrand, offer.pack.total, offer.pack.count],
      [title, strain, brand, weight, count]);
  });
  const groups = model.groupOffers(catalog);
  assert.deepEqual(groups.map(group => group.strain).sort(),
    ['Example #18 (F2)', 'Glitter Bomb', "L'Orange", 'OMG', 'Orion', 'Top Gun'].sort());
  assert.equal(groups.find(group => group.strain === 'OMG').offers.length, 3);
});

test('mixed vape labels survive packaging cleanup without inventing a cultivar', () => {
  const brand = 'Dizgo Collective';
  const fixtures = [
    ['Dizgo Live Rosin Cart .5g Gas Blend/Mixed Strains', 'Mixed Strains', 'Cart', 'Mixed Strains'],
    ['Dizgo Mixed Strain | .5G Live Rosin Cart Only | Hybrid', 'Mixed Strains', undefined, 'Mixed Strains'],
    ['Dizgo Collective Mixed | Rosin | .5g Cart | Dizgo', 'Mixed', '.5g Cart', 'Mixed Strains'],
    ['Dizgo Cherry Kush | 1g | Live Resin Disposable', 'Cherry Kush', undefined, 'Cherry Kush'],
    ['Dizgo Dizgo .5g Rosin Vape Cartridge', 'Dizgo .5g Rosin Vape Cartridge', undefined, null],
  ];
  const brands = [{name: brand, aliases: ['Dizgo']}];
  const catalog = fixtures.map(([product_name, strain, menu_strain], i) => ({
    id: String(i), retailer: 'Retailer', retailer_id: 'store', brand, strain, menu_strain, product_name,
    category: 'Vape', package_g: i === 3 ? 1 : 0.5, price: 20, url: `https://example.com/products/vape-${i}`,
  }));
  const {catalog: published} = mergeCatalog({brands, catalog, retailers: []}, {
    brands: [], strains: [{canonical_name: 'Cherry Kush'}], retailers: [], offers: [],
  });
  published.forEach((offer, i) => {
    const cards = model.groupOffers([offer]);
    const expected = fixtures[i][3];
    assert.deepEqual(cards.map(card => card.strain), expected ? [expected] : []);
    if (expected) assert.equal(cards[0].type, 'Vape');
  });
});

test('vape and loose extract offers share comparable extract price groups', () => {
  const make = (product_name, category, price, package_g = 1) => ({
    product_name, category, price, package_g, strain: 'Example Cultivar',
    retailer: 'Example Store', brand: 'Example Brand',
  });
  const items = [
    make('Example Live Rosin Disposable 0.5g', 'Vape', 30, 0.5),
    make('Example Cured Resin', 'Concentrates', 40),
    make('Example Rosin', 'Concentrates', 55),
    make('Example Live Resin Cart', 'Vape', 50),
    make('Example Resin', 'Concentrates', 45),
    make('Example Distillate 1g with live resin terpenes', 'Vape', 35),
    make('Example 1g Disposable', 'Vape', 25),
    make('Example Concentrate', 'Concentrates', 30),
    make('Example Live Rosin Infused Pre-Roll', 'Preroll', 15),
  ];
  assert.deepEqual(items.map(offer => model.priceCategoryOf(offer)), [
    'Rosin', 'Resin', 'Rosin', 'Resin', 'Resin',
    'Distillate', 'Distillate', 'Distillate', 'Preroll',
  ]);
  assert.equal(model.typeOf(items[0]), 'Vape');
  assert.equal(model.typeOf(items[1]), 'Concentrates');
  assert.equal(model.extractTypeOf(items[5]).inferred, false);
  assert.equal(model.extractTypeOf(items[6]).inferred, true);
  const distinct = items.map((offer, i) => ({
    ...offer, menu_strain: 'Cultivar ' + i,
  }));
  const rank = type => model.rankPriceCaptures(distinct, type, 'retailer', () => ({key: 'store', name: 'Example Store'}));
  assert.deepEqual(rank('Rosin'), [{name: 'Example Store', count: 2, avg: 57.5}]);
  assert.deepEqual(rank('Resin'), [{name: 'Example Store', count: 3, avg: 45}]);
  assert.deepEqual(rank('Distillate'), [{name: 'Example Store', count: 3, avg: 30}]);
});

test('Minny Grown disposable labels preserve the named cultivar and default unspecified extract', () => {
  const brand = 'Minny Grown';
  const fixtures = [
    ['Minny Grown Minny Grown Disposable - AK-47 1g', 'AK-47'],
    ['Minny Grown Minny Grown OG Kush Hybrid Dispo 1G', 'OG Kush'],
    ['Minny Grow Blue Dream Disposable 1G Vape', 'Blue Dream'],
  ];
  const brands = [{name: brand, aliases: ['Minny Grow', 'Minnygrown']}];
  const strains = fixtures.map(([, canonical_name]) => ({canonical_name}));
  const catalog = fixtures.map(([product_name], i) => ({
    id: String(i), retailer: 'Retailer', retailer_id: 'store', brand: i===2?'Minny Grow':brand,
    strain: product_name, product_name, category: 'Vape', package_g: 1, price: 20,
    url: `https://example.com/products/disposable-${i}`,
  }));
  const result = mergeCatalog({brands, catalog, retailers: []}, {brands: [], strains, retailers: [], offers: []});
  assert.deepEqual(result.catalog.map(offer => model.enriched(offer).displayStrain), fixtures.map(([,strain])=>strain));
  assert.ok(result.catalog.every(offer => model.enriched(offer).displayBrand===brand && model.extractTypeOf(offer).inferred));
});

test('Good Green alias joins Good Greens in the filter and ranking without double counting', () => {
  const rows = Array.from({length: 10}, (_, i) => ({
    retailer: 'Example Retailer', retailer_id: 'example', menu_strain: 'Cultivar ' + i,
    brand: i % 2 ? 'Good Green' : 'Good Greens', category: 'Flower', package_g: 3.5,
    price: 35, checked_at: '2026-12-01T10:00:00Z',
  }));
  rows.push({...rows[0], brand: 'Good Green', menu_brand: 'Good Green', price: 42,
    checked_at: '2026-12-02T10:00:00Z'});
  assert.deepEqual([...new Set(rows.map(row => model.enriched(row).displayBrand))], ['Good Greens']);
  assert.deepEqual(model.rankPriceCaptures(rows, 'Flower', 'brand', offer => ({
    key: offer.displayBrand.toLowerCase(), name: offer.displayBrand,
  })), [{name: 'Good Greens', count: 10, avg: 10.2}]);
  assert.equal(model.canonicalBrand('Green Goods'), 'Green Goods');
});

test('product-form and extract filters overlap only when the listing supports them', () => {
  const filters = [...model.productFormFilters.map(([key]) => key), ...model.extractPriceCategories];
  const cases = [
    [{product_name: 'Live resin 510 cartridge'}, ['Vape', 'Cart', 'Resin'], 'Cart · Resin'],
    [{product_name: 'Distillate disposable pen'}, ['Vape', 'Pen', 'Distillate'], 'Pen · Distillate'],
    [{product_name: 'Live resin all-in-one'}, ['Vape', 'Pen', 'Resin'], 'Pen · Resin'],
    [{product_name: 'Live rosin jar', category: 'Concentrates'}, ['Puck', 'Rosin'], 'Puck · Rosin'],
    [{product_name: 'Distillate puck'}, ['Puck', 'Distillate'], 'Puck · Distillate'],
    [{product_name: 'Live rosin vape pen'}, ['Vape', 'Rosin'], 'Rosin'],
    [{product_name: 'Distillate', category: 'Concentrates'}, ['Puck', 'Distillate'], 'Distillate'],
    [{extract_type: 'Live resin'}, ['Resin'], 'Resin'],
    [{product_name: 'AIO vape cart', category: 'Vape'}, ['Vape', 'Distillate'], 'Distillate (assumed)'],
    [{product_name: 'Live rosin add to cart'}, ['Rosin'], 'Rosin'],
    [{product_name: 'Example', category: 'Concentrates'}, ['Puck', 'Distillate'], 'Distillate (assumed)'],
    [{product_name: 'Example', price: 35, package_g: 0.5}, [], null],
    [{product_name: 'Example Cured Sugar', category: 'Concentrates'}, ['Puck'], 'Cured Sugar'],
    [{product_name: 'Rosin / Resin', category: 'Concentrates'}, ['Puck'], 'Concentrates'],
    [{product_name: 'Rosin / Resin', extract_type: 'Live Rosin'}, ['Rosin'], 'Rosin'],
    [{product_name: 'Rosin infused pre-roll', category: 'Preroll'}, [], 'Preroll'],
  ];
  for (const [offer, expected, label] of cases) {
    assert.deepEqual(filters.filter(filter => model.matchesTypeFilter(offer,filter)), expected, JSON.stringify(offer));
    assert.equal(model.offerTypeLabel(offer), label, JSON.stringify(offer));
  }
});

test('retailer rankings distinguish carts, pens and pucks and retain extract-only pricing', () => {
  const rows = ['Live resin cartridge', 'Rosin disposable', 'Rosin puck', 'Live resin'].map((title,i) => ({
    retailer: 'Shop', retailer_id: 'shop', brand: 'Example', price: 20+i, package_g: 0.5,
    menu_strain: 'Example Cultivar', product_name: title,
  }));
  const ranks = type => model.rankPriceCaptures(rows,type,'retailer',o => ({key:o.retailer_id,name:o.retailer}));
  assert.deepEqual(ranks('Vape'), [{name:'Shop',count:2,avg:41}]);
  assert.deepEqual(ranks('Cart'), [{name:'Shop',count:1,avg:40}]);
  assert.deepEqual(ranks('Pen'), [{name:'Shop',count:1,avg:42}]);
  assert.deepEqual(ranks('Puck'), [{name:'Shop',count:1,avg:44}]);
  assert.deepEqual(ranks('Rosin'), [{name:'Shop',count:2,avg:43}]);
  assert.deepEqual(ranks('Resin'), [{name:'Shop',count:2,avg:43}]);

  const sameCartDifferentExtract = ['Live rosin cartridge', 'Live resin cartridge'].map((product_name,i) => ({
    ...rows[0], product_name, price: 20 + 10*i,
  }));
  assert.deepEqual(model.rankPriceCaptures(sameCartDifferentExtract,'Cart','retailer',o => ({key:o.retailer_id,name:o.retailer})),
    [{name:'Shop',count:2,avg:50}]);
});

test('a weighted badder descriptor does not become the strain heading', () => {
  const brand = 'Waabigwan Mashkiki';
  const source = {
    id: 'badder-record', store_id: 'legacy-minneapolis', retailer: 'Legacy Cannabis Minneapolis',
    product_name: brand + ' - 1g Live Badder - Buttery Tartz',
    strain: '', brand: '', category: 'Concentrates', package_g: 1,
  };
  const url = 'https://example.test/minneapolis/brand/waabigwan-mashkiki-1g-live-badder-buttery-tartz';
  const {catalog} = mergeCatalog({brands: [{name: brand, aliases: []}], catalog: [], retailers: []},
    {brands: [], strains: [], retailers: [], offers: [
      {public_json: JSON.stringify(source), source_url: url, price_cents: 6500},
    ]});
  const [published] = catalog;
  const card = model.enriched(published);
  assert.equal(published.menu_strain, 'Buttery Tartz');
  assert.equal(card.displayStrain, 'Buttery Tartz');
  assert.equal(card.displayBrand, brand);
  assert.equal(card.pack.total, 1);
  assert.equal(card.price, 65);
  assert.equal(model.offerTypeLabel(card), 'Distillate (assumed)');
  assert.equal(model.canonicalListingHeading('- 1g Live Badder - Buttery Tartz'), 'Buttery Tartz');
  assert.equal(model.canonicalListingHeading('Buttery Tartz'), 'Buttery Tartz');
});

test('Munch Cap Junky keeps the confirmed RCWM brand and Hinckley retailer across rescans', () => {
  const url = 'https://www.leafly.com/dispensary-info/munch-cannabis-co/p/652646620/cap-junky-1-gram-pre-roll?variant=3509068411';
  const munch = {license_id: 'MICRO-L24-000028-02-AUR', display_name: 'Munch Cannabis Company',
    address: '25246 Rice Road Hinckley MN 55037'};
  const munchiez = {license_id: 'MICRO-L25-000977-01-AUR', display_name: 'MUNCHIEZ CANNABIS MN',
    address: '1670 White Bear Avenue N Saint Paul MN 55106'};
  const archived = {
    id: 'auto-2da0ee0c13beea46bd', retailer_id: munchiez.license_id, retailer: munchiez.display_name, city: 'Saint Paul',
    product_name: 'Cap Junky', strain: 'Cap Junky', master_strain: 'Cap Junky', brand: '',
    category: 'Preroll', package_g: 1, price: 14, url, reviewed_identity: true,
    checked_at: '2026-11-20T15:02:42Z',
  };
  const observed = {
    id: 'rescanned', store_id: munchiez.license_id, retailer: archived.retailer, product_name: archived.product_name,
    strain: archived.strain, brand: 'Weed', category: archived.category, package_g: 1,
  };
  const source_url = url.replace('www.leafly.com', 'leafly.com').replace('cap-junky-1-gram-pre-roll', 'renamed');
  const {catalog} = mergeCatalog({
    brands: [], retailers: [], catalog: [
      archived, {...archived, id: 'different-variant', url: url.replace('3509068411', '999')},
    ],
  }, {retailers: [munch, munchiez], brands: [], strains: [], offers: [{
    retailer_key: munchiez.license_id, source_url, observed_at: '2026-12-13T15:00:00Z', price_cents: 1500, public_json: JSON.stringify(observed),
  }]});
  assert.deepEqual(catalog.map(({id, brand, price}) => [id, brand, price]), [
    [archived.id, 'Redwood County Weed Management', 15], ['different-variant', '', 14],
  ]);
  assert.deepEqual(catalog.map(({retailer_id, retailer, city, address}) => [retailer_id, retailer, city, address]), [
    [munch.license_id, munch.display_name, 'Hinckley', munch.address],
    [munchiez.license_id, munchiez.display_name, 'Saint Paul', munchiez.address],
  ]);
  assert.equal(model.enriched(catalog[0]).displayBrand, 'Redwood County Weed Management');
  assert.equal(model.enriched(catalog[0]).displayType, 'Preroll');
  assert.equal(catalog[0].package_g, 1);
});

test('Apex Oranges joins the Apex Orange strain card with its original offers', () => {
  const current = {id: 'current', strain: 'Apex Orange', master_strain: 'Apex Orange',
    product_name: 'Apex Orange', retailer_id: 'first', retailer: 'First Store', category: 'Flower', brand: 'RYTHM',
    package_g: 7, price: 52, url: 'https://example.com/products/apex-orange'};
  const historical = {id: 'historical', strain: 'Apex Oranges', product_name: 'Apex Oranges',
    reviewed_identity: true, retailer_id: 'second', retailer: 'Second Store', category: 'Flower',
    brand: 'RYTHM', package_g: 3.5, price: 38, url: 'https://example.org/products/apex-orange'};
  assert.equal(model.enriched(historical).displayStrain, 'Apex Orange');
  const groups = model.groupOffers([current, historical]);
  assert.deepEqual(groups.map(group => group.strain), ['Apex Orange']);
  assert.deepEqual(groups[0].offers.map(offer => offer.id).sort(), ['current', 'historical']);
});

test('Highnorth Atlas menu renames keep one offer for the reviewed Flowhub variant', () => {
  const base = 'https://highnorthcg.dispensary.shop/rec/preroll/pdp/';
  const variant = 'bd3cc216-01fa-45b9-ae56-74714f03da18';
  const latestTitle = 'Dizgo Atlas THC+CBD Preroll | 0.35g 2pk';
  const olderTitle = 'Dizgo Atlas pre-roll 0.35g - 2 pack';
  const row = (id, title, slug, observed_at, variantId = variant) => ({
    source_url: base + slug + '/v/' + variantId, observed_at, price_cents: 811,
    public_json: JSON.stringify({id, retailer: 'Highnorth', store_id: 'highnorth',
      strain: title, product_name: title, brand: 'Dizgo Collective', category: 'Preroll', package_g: 0.7}),
  });
  const latest = row('latest', latestTitle, 'atlas-thc%2Bcbd', '2026-12-12T03:25:59Z');
  const {catalog} = mergeCatalog({brands: [], retailers: [], catalog: []}, {
    retailers: [], brands: [], strains: [], offers: [
      latest, row('older', olderTitle, 'atlas-pre-roll', '2026-12-07T15:02:23Z'),
      row('separate', 'Dizgo Atlas Reserve | 0.35g 2pk', 'atlas-reserve', '2026-12-07T15:02:23Z', 'another-variant'),
    ],
  });
  assert.deepEqual(catalog.map(offer => offer.id), ['latest', 'separate']);
  const offer = model.enriched(catalog[0]);
  assert.deepEqual([offer.displayStrain, offer.displayBrand, offer.category, offer.pack.total, offer.price, offer.url],
    ['Atlas', 'Dizgo Collective', 'Preroll', 0.7, 8.11, latest.source_url]);
  assert.equal(catalog[1].reviewed_identity, undefined);
});

test('D’Ope Aurora blend names share one resin card without merging other products', () => {
  const base = {brand: "D'Ope", category: 'Concentrates', package_g: 1, price: 60};
  const rows = [
    {...base, id: 'blend', strain: 'Aurora Blend', product_name: 'Aurora Blend',
      retailer: 'Tranquil Gardens', url: 'https://example.com/product/aurora-blend'},
    {...base, id: 'cannabis-blend', strain: 'Aurora Cannabis Blend', product_name: 'Aurora Cannabis Blend Badder',
      retailer: 'The Stash & Co', url: 'https://example.com/product/aurora-cannabis-blend'},
    {...base, id: 'mix-1', strain: 'Aurora Mix', product_variant: '#1',
      retailer: 'Aurora Cannabis', url: 'https://example.com/menu'},
    {...base, id: 'mix-2', strain: 'Aurora Mix', product_variant: '#2',
      retailer: 'Aurora Cannabis', url: 'https://example.com/menu'},
  ];
  const other = {...base, id: 'other', strain: 'Zkittles × Yellow Zushi / Aurora Mix',
    product_name: 'Zkittles × Yellow Zushi / Aurora Mix', retailer: 'The Stash & Co'};
  const groups = model.groupOffers([...rows, other]);
  const aurora = groups.find(group => group.strain === 'Aurora Mix');
  assert.equal(groups.length, 2);
  assert.equal(aurora.offers.length, 4);
  assert.deepEqual([...new Set(aurora.offers.map(row => model.extractTypeOf(row).category))], ['Resin']);
  assert.equal(model.auroraResinIdentity(other), null);

  const sourceBlend = 'Cereal Milk x Purple Octane x GMO Rootbeer x Special Kush';
  const legacy = {...base, id: 'legacy-blend', strain: sourceBlend,
    product_name: `D’Ope ${sourceBlend} #1 1g Live Resin`, retailer: 'Aurora Cannabis'};
  const published = mergeCatalog({catalog: [...rows, legacy], retailers: [], brands: []}, {
    retailers: [], brands: [], offers: [], strains: [{canonical_name: 'Aurora Mix', aliases: sourceBlend}],
  }).catalog;
  assert.equal(published.length, 5);
  assert.ok(published.every(row => row.menu_strain === 'Aurora Mix' && row.extract_type === 'Resin'));
});

test('published headings apply approved aliases to archived and rescanned offers', () => {
  const names = [
    ['Auto Pilot', 'Autopilot'],
    ['Avio - Auto Pilot Infused Preroll', 'Autopilot'],
    ['PR Auto Pilot Distillate Infused Pre-Roll', 'Autopilot'],
    ['Apex Oranges', 'Apex Orange'],
    ['Double Sour Grapes', 'Double Sour Grape'],
    ['Gods Breath', "God's Breath"],
    ['Cloud Berry', 'Cloudberry'],
    ['Star-Dust', 'Star-Dust'],
    ['Stard Ust', 'Stard Ust'],
    ['Stardust', 'Stardust'],
  ];
  const archived = names.map(([name], index) => ({
    id: 'archived-' + index, retailer: 'Store ' + index, retailer_id: 'store-' + index, strain: name, product_name: name,
    brand: 'Avio', category: 'Preroll', package_g: 1, price: 20, reviewed_identity: index !== 1 && index !== 2,
    ...(index === 4 && {master_strain: name, menu_strain: name}),
    url: 'https://example.com/products/' + index,
  }));
  const {catalog} = mergeCatalog({
    brands: [], retailers: [], catalog: archived,
  }, {
    retailers: [], brands: [],
    strains: [
      {canonical_name: 'Autopilot', aliases: 'Autopilot XXL'},
      {canonical_name: 'Apex Orange', aliases: 'Apex Oranges'},
      {canonical_name: "God's Breath"},
      {canonical_name: 'Double Sour Grape'},
      {canonical_name: 'Double Sour Grapes'},
      {canonical_name: 'Star-Dust'},
      {canonical_name: 'Stard Ust'},
    ],
    entityAliases: [{entity_type: 'strain', observed_name: 'Double Sour Grapes', canonical_name: 'Double Sour Grape'}],
    offers: [{
      source_url: 'https://example.com/products/fresh', price_cents: 2100,
      public_json: JSON.stringify({id: 'fresh', store_id: 'store', retailer: 'Store',
        strain: 'Auto Pilot', product_name: 'Auto Pilot', brand: 'Avio', category: 'Preroll', package_g: 1}),
    }],
  });
  // Compact matching must not resolve a name that fits two distinct masters.
  const expected = names.map(([, name]) => name);
  assert.deepEqual(catalog.map(offer => model.enriched(offer).displayStrain), [...expected, 'Autopilot']);
  const cards = model.groupOffers(catalog);
  assert.deepEqual(cards.find(card => card.strain === 'Autopilot').offers.map(offer => offer.id),
    ['archived-0', 'archived-1', 'archived-2', 'fresh']);
});

test('badges, brand and weight labels, and cross spellings stay out of public strain cards', () => {
  const leafly = 'https://www.leafly.com/dispensary-info/the-stash-co----minnesota-/p/';
  const banjerine = "Best seller Cartridge d'Ope Cannabis - Banjerine Sativa Live Resin Disposable";
  const blackberry = 'Budget Budz Blackberry Fire (Budget Budz) - 3.5g';
  const cheddar = 'Minny Grown - 3.5g Flower Cheddar Cheeze (H)';
  const cereal = 'Cereal Milk x Purple Octane x GMO Rootbeer x Special Kush #1';
  const rows = [
    ['banjerine', banjerine, "D'Ope", 'Vape', 1, leafly + '654254078/banjerine?variant=3539832597'],
    ['badge', 'Best seller', "D'Ope", 'Vape', 1],
    ['blackberry', blackberry, 'Budget Budz', 'Flower', 3.5],
    ['cheddar', 'Cheddar Cheese', 'Minny Grown', 'Flower', 3.5],
    ['cheeze', 'Cheddar Cheeze Flower', 'Minny Grown', 'Flower', 3.5],
    ['legacy-cheeze', cheddar, 'Minny Grown', 'Flower', 3.5],
    ['whisky', 'Bourbon Berry × Whisky Zulu', "D'Ope", 'Concentrates', 1],
    ['whiskey', 'Bourbon Berry x Whiskey Zulu', "D'Ope", 'Concentrates', 1],
    ['cereal-x', cereal, "D'Ope", 'Concentrates', 1],
    ['cereal-times', cereal.replaceAll(' x ', ' × '), "D'Ope", 'Concentrates', 1],
  ].map(([id, strain, brand, category, package_g, url]) => ({
    id, strain, brand, category, package_g, product_name: strain,
    retailer_id: id, retailer: 'Store ' + id, price: 30,
    url: url || 'https://example.com/products/' + id,
    ...(category === 'Concentrates' && {reviewed_identity: true, extract_type: 'Resin'}),
  }));
  const {catalog} = mergeCatalog({
    catalog: rows, retailers: [], brands: ['Budget Budz', 'Minny Grown', "D'Ope"].map(name => ({name})),
  }, {retailers: [], brands: [], strains: [], offers: []});
  const groups = model.groupOffers(catalog);
  const byName = new Map(groups.map(group => [group.strain, group.offers]));
  assert.equal(groups.length, 5);
  assert.deepEqual(byName.get('Cheddar Cheese').map(offer => offer.id), ['cheddar', 'cheeze', 'legacy-cheeze']);
  assert.deepEqual(byName.get('Bourbon Berry x Whiskey Zulu').map(offer => offer.id), ['whisky', 'whiskey']);
  assert.deepEqual(byName.get(cereal).map(offer => offer.id), ['cereal-x', 'cereal-times']);
  assert.equal(byName.get('Blackberry Fire')[0].displayBrand, 'Budget Budz');
  const [offer] = byName.get('Banjerine');
  assert.deepEqual([offer.displayType, model.extractTypeOf(offer).category, offer.strain_type, offer.pack.total],
    ['Vape', 'Resin', 'Sativa', 1]);
});

test('Cloudberry keeps the reviewed vape line and Dulche de Fresa uses the established strain alias', () => {
  const leafly = 'https://www.leafly.com/dispensary-info/the-stash-co----minnesota-/p/';
  const variants = [
    ['voyager', 'Cloud Berry', 'Moonwake Junction Cloud Berry | 1g | Disposable', 'Moonwake Junction', 'Vape', 1,
      'https://voyager-mankato.dispensary.shop/rec/vapes/pdp/cloud-berry/v/3179d5d2-2622-40ad-be34-da7723495bfe'],
    ['stash', 'Cloudberry', 'Moon Wake Junction - Cloudberry Live Resin Disposable Vape', 'Moon Wake Junction', 'Vape', 1,
      leafly + '654638532/cloudberry?variant=3548209244'],
    ['dulce', 'Dulce de Fresa', 'Marawanna Dulce de Fresa Live Rosin', 'Marawanna', 'Concentrates', 0.5,
      'https://example.com/products/dulce'],
    ['dulche', 'Dulche De Fresa', 'Marawanna - Dulche De Fresa Live Rosin', 'Marawanna', 'Concentrates', 0.5,
      leafly + '652474474/marawanna-dulche-de-fresa-live-rosin?variant=3494919213'],
  ];
  const offers = variants.map(([id, strain, product_name, brand, category, package_g, source_url]) => ({
    source_url, price_cents: 4000, public_json: JSON.stringify({
      id, retailer: id, store_id: id, strain, product_name, brand, category, package_g,
    }),
  }));
  const {catalog} = mergeCatalog({catalog: [], retailers: [], brands: []}, {
    retailers: [], strains: [], brands: [{canonical_name: 'Verist Fields', aliases: 'Moonwake Junction, Moon Wake Junction'}],
    offers,
  });
  const groups = model.groupOffers(catalog);
  assert.deepEqual(groups.map(group => [group.strain, group.offers.length]), [['Cloudberry', 2], ['Dulce de Fresa', 2]]);
  for (const offer of groups[0].offers) {
    assert.equal(offer.displayBrand, 'Moon Wake Junction');
    assert.equal(offer.parent_company, 'Verist Fields');
    assert.deepEqual(model.extractTypeOf(offer), {category: 'Resin', inferred: false});
    assert.equal(offer.pack.total, 1);
  }
  for (const offer of groups[1].offers) {
    assert.equal(model.extractTypeOf(offer).category, 'Rosin');
    assert.equal(offer.pack.total, 0.5);
  }
});

test('Dutchie carts and disposables with one store menu link remain distinct', () => {
  const url = 'https://example.com/menu';
  const variants = ['Cartridge', 'Disposable'].map((form, i) => ({
    id: `offer-${i}`, store_id: 'shop', retailer: 'Shop', source_id: `product-${i}:1g`,
    brand: 'Minny Grown', product_name: `Minny Grown OG Kush ${form}`,
    strain: 'OG Kush', category: 'Vape', package_g: 1, source_method: 'dutchie_menu',
  }));
  const offers = variants.map(value => ({
    offer_key: `scanner:${value.id}`, source_url: url, observed_at: '2026-12-13',
    price_cents: 7000, public_json: JSON.stringify(value),
  }));
  const {catalog} = mergeCatalog({catalog: [], retailers: [], brands: []},
    {retailers: [], brands: [], strains: [], offers});
  assert.deepEqual(catalog.map(value => value.source_id), variants.map(value => value.source_id));
  const groups = model.groupOffers(catalog);
  assert.deepEqual(groups.map(value => [value.strain, value.offers.length]), [['OG Kush', 2]]);
});
