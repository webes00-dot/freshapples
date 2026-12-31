import assert from 'node:assert/strict';
import test from 'node:test';
import {explicitWeight, offerQuality} from '../../src/offer-quality.js';
import {assessScannerRows} from '../../src/scanner-ingest.js';
import {mergeCatalog} from '../../src/live-catalog.js';

test('weights retain the full fraction, distinguish potency, and handle explicit multipacks', () => {
  for (const [text, grams] of [['1/2 oz',14],['½ ounce',14],['1 / 4 oz.',7],
    ['14g bag (1/2 oz.)',14],['1/8 oz',3.5],['.5 g',0.5],['1/2 g',0.5],
    ['5x.5g',2.5],['0.5 gram x 5',2.5],['5pk (0.5 G ea)',2.5],['100 mg',null],['1/0 oz',null]]) {
    assert.equal(explicitWeight(text).grams, grams, text);
  }
  assert.equal(explicitWeight('3.5 g or 7g').ambiguous,true);
});

const incident = {id:'historical',product_name:'Gorilla Glue #4',brand:'Trailhead Cannabis',
  category:'Flower',package_g:1,price:162.10,weight_source:'1g',reviewed_identity:true,
  retailer:'Higherplace — Chaska',retailer_id:'store',url:'https://example.com/menu'};

test('the historical one-gram error is held even with reviewed identity', () => {
  assert.deepEqual(offerQuality(incident).reasons,['implausible_price_per_gram']);
  const {catalog} = mergeCatalog({catalog:[incident], brands:[], retailers:[]},
    {retailers:[],brands:[],strains:[],offers:[]});
  assert.deepEqual(catalog,[]);
});

test('normalization permits verified half ounces, keeps audit source, and holds unknown sizes or conflicts', () => {
  const good = {...incident,package_g:null,weight_source:null,price_cents:16210,
    raw_source:{title:'Original Glue – 14g Bag (1/2 oz.)',weight_label:'½ ounce'}};
  const unknown = {...good,raw_source:{title:'Flower'}};
  const conflict = {...good,package_g:1,price:20};
  const {accepted,held} = assessScannerRows([good,unknown,conflict]);
  assert.equal(accepted.length,1);
  assert.equal(accepted[0].package_g,14);
  assert.equal(accepted[0].raw_source,good.raw_source);
  assert.deepEqual(held.map(row => row.reasons),[['unknown_package_weight'],['conflicting_package_weight']]);
  assert.equal(held[1].offer.package_g,1);
});

test('retains stated total for packs, deli portions and nominal eighths', () => {
  for (const offer of [
    {category:'Preroll',product_name:'Sample .35g Pre Roll 5 pack',package_g:1.75,price:28},
    {category:'Flower',product_name:'Deli flower',package_g:0.5,price:20},
    {category:'Flower',product_name:'Sample 3.5g',package_g:4,price:42},
  ]) assert.deepEqual(offerQuality(offer).reasons,[]);
});

test('scanner fills an exact retailer variant from recorded evidence before validation', async () => {
  const {DatabaseSync} = await import('node:sqlite');
  const {readSkuEvidence} = await import('../../src/sku-evidence.js');
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE scanner_offers(offer_key TEXT, observed_at TEXT, public_json TEXT);
    CREATE TABLE retailers(id INTEGER, source_key TEXT, license_id TEXT, do_not_publish INTEGER);
    CREATE TABLE brands(id INTEGER, canonical_name TEXT, do_not_publish INTEGER);
    CREATE TABLE strains(id INTEGER, canonical_name TEXT, do_not_publish INTEGER, review_status TEXT);
    CREATE TABLE products(source_key TEXT, raw_json TEXT, brand_id INTEGER, canonical_strain_id INTEGER, retailer_id INTEGER);
    INSERT INTO retailers VALUES (1,'store','store',0);
    INSERT INTO brands VALUES (1,'Marawanna',0);
    INSERT INTO strains VALUES (1,'Dulche de Fresa',0,'reviewed');
    INSERT INTO products VALUES (
      'archive:old','["old","Store","Dulche de Fresa Live Rosin","Dulche de Fresa","Marawanna","Concentrates","0.5","40","https://example.com/menu"]',
      1,1,1
    );
  `);
  const prior = {
    id:'old', store_id:'store', source_id:'leafly:123:456', url:'https://example.com/menu?variant=456',
    product_name:'Dulche de Fresa Live Rosin', strain:'Dulche de Fresa', brand:'Marawanna', category:'Concentrates',
    package_g:0.5, price_cents:4500, checked_at:'2026-12-12T16:00:00+00:00',
    raw_source:{title:'Dulche de Fresa Live Rosin',weight_label:'0.5g'},
  };
  db.prepare('INSERT INTO scanner_offers VALUES (?,?,?)').run('scanner:old',prior.checked_at,JSON.stringify(prior));
  const incoming = {
    ...prior,id:'new', checked_at:'2026-12-13T16:00:00+00:00', price_cents:3677,
    category:'',brand:'',strain:'',package_g:null,raw_source:{title:'Dulche de Fresa Live Rosin',weight_label:null},
  };
  const otherPack = {...incoming,id:'other',source_id:'leafly:123:789',url:'https://example.com/menu?variant=789',
    category:'Concentrates'};
  const conflict = {...incoming,id:'conflict',category:'Concentrates',package_g:1,
    raw_source:{title:'Dulche de Fresa Live Rosin',weight_label:'0.5g'}};
  const supportedAcrossStores = {...incoming,id:'cross-store',store_id:'other-store',source_id:'distinct',
    brand:'Marawanna',category:'Concentrates',raw_source:{...incoming.raw_source,weight_label:'0.5g'}};
  const rows = [incoming, otherPack, conflict, supportedAcrossStores];
  const evidence = await readSkuEvidence({
    prepare: sql => ({bind: value => ({all: () => ({results: db.prepare(sql).all(value)})})}),
  }, rows);
  const {accepted,held} = assessScannerRows(rows,evidence);
  assert.deepEqual(accepted.map(o=>[o.id,o.strain,o.brand,o.category,o.package_g,o.price_cents]), [
    ['new','Dulche de Fresa','Marawanna','Concentrates',0.5,3677],
    ['cross-store','Dulche de Fresa','Marawanna','Concentrates',0.5,3677],
  ]);
  assert.equal(accepted[0].raw_source,incoming.raw_source);
  assert.equal(accepted[0].sku_evidence.package_g,'scanner:old');
  assert.equal(accepted[1].sku_evidence.strain,'scanner:old');
  assert.deepEqual(held.map(o=>[o.offer.id,o.reasons]), [
    ['other',['unknown_package_weight']],
    ['conflict',['conflicting_package_weight']],
  ]);
  db.close();
});

test('Buds format never supplies SKU brand evidence; exact previously identified variant can do so', () => {
  const generic = {id:'deli',store_id:'store',source_id:'variant-1',url:'https://example.com/products/deli',
    product_name:'Purple Octane 4g',strain:'Purple Octane',brand:'Buds',category:'Flower',
    package_g:4,price_cents:4000,checked_at:'2026-12-15T16:00:00+00:00'};
  const prior = {...generic, id:'previous',brand:'Named Cultivator'};
  const known = [{key:'scanner:previous',offer:prior,observedAt:'2026-12-14T16:00:00+00:00'}];
  const different = {...generic,id:'other',source_id:'variant-2'};
  const {accepted} = assessScannerRows([generic,different],known);
  assert.deepEqual(accepted.map(o=>[o.brand,o.source_brand_label,o.product_variant,o.category]),[
    ['Named Cultivator','Buds','Deli Style','Flower'],
    ['Brand not confirmed','Buds','Deli Style','Flower'],
  ]);
  assert.equal(accepted[0].sku_evidence.brand,'scanner:previous');
  assert.equal(assessScannerRows([generic],[{...known[0],offer:{...prior,brand:'Buds'}}]).accepted[0].brand,'Brand not confirmed');
});

test('reviewed Altitude rosin variants use 1 g without altering raw menu evidence', () => {
  const original = {
    store_id:'MICRO-L25-001295-01-AUR', source_method:'dutchie_menu', category:'Concentrates',
    product_name:'VALLEY FROST LIVE ROSIN - VERIST FIELDS', source_id:'6b301eaa1d35410023de1c4c:7g',
    package_g:7, price_cents:9500, raw_source:{weight_label:'7g'},
  };
  const cured = {...original, product_name:'PRAIRIE TRAILS CURED ROSIN - VERIST FIELDS',
    source_id:'6b301eaa1d35410023de1c4b:7g',price_cents:8500};
  const {accepted,held} = assessScannerRows([original,cured]);
  assert.equal(held.length,0);
  assert.deepEqual(accepted.map(row => [row.package_g,row.price_cents,row.raw_source.weight_label]),
    [[1,9500,'7g'],[1,8500,'7g']]);
  assert.deepEqual(offerQuality(accepted[0]),{grams:1,reasons:[]});
  for (const other of [{...original,store_id:'other-store'},{...original,source_id:'other-variant'},
    {...original,product_name:'VALLEY FROST LIVE ROSIN MULTIPACK'}]) {
    assert.deepEqual(offerQuality(other),{grams:7,reasons:[]});
  }
  assert.deepEqual(offerQuality({...original,price_cents:18100}).reasons,['implausible_price_per_gram']);
});
