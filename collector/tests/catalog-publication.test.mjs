import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { liveCatalog, mergeCatalog } from '../../src/live-catalog.js';
import { reconcileMasterCards } from '../../src/master-cards.js';
import { filterMarketHistory, publicationRules, publicationState } from '../../src/catalog-publication.js';
import worker from '../../src/worker.js';

const url = 'https://catalog.example';
const snapshot = {
  retailers: [{id:'location-a',name:'Example — A'},{id:'location-b',name:'Example — B'}],
  brands: [{name:'Named Cultivator', aliases:['Legacy Grower']},{name:'Visible Grower'}],
  catalog: [
    {id:'a', retail:'a', retailer:'Example — A',retailer_id:'location-a',brand:'Legacy Grower',
      strain:'Cultivar A',category:'Flower',package_g:3.5,price:35,url:url+'/a'},
    {id:'b', retailer:'Example — B',retailer_id:'location-b',brand:'Visible Grower',
      strain:'Cultivar B',category:'Flower',package_g:3.5,price:70,url:url+'/b'},
  ],
  business_tags: {brands:[{name:'Legacy Grower'},{name:'Visible Grower'}],
    retailers:[{id:'location-a',name:'Example — A'},{id:'location-b', name:'Example — B'}]},
  strain_genetics: [{strain:'Cultivar A'},{strain:'Cultivar B'}],
  strain_types: {'cultivar a':'Sativa','cultivar b':'Indica'},
  strain_profile_references: {'Cultivar A':{},'Cultivar B':{}},
  manifest: {listings:2,retailers:2},
};

const fresh = {
  offer_key:'scanner:scan-a', retailer_key:'an-old-license', observed_at:'2026-12-05T09:00:00+00:00',
  price_cents:3500, source_url:url+'/scan', public_json:JSON.stringify({
    id:'scan-a',store_id:'an-old-license',retailer:'Example West',brand:'Other Alias',strain:'Former Cultivar',
    product_name:'Former Cultivar',category:'Flower',package_g:3.5,
  }),
};

const base = {
  retailers:[{id:1,source_key:'location-a',license_id:'location-a',display_name:'Example — A'},
    {id:2,source_key:'location-b',license_id:'location-b',display_name:'Example — B'}],
  brands:[{canonical_name:'Named Cultivator',aliases:'Legacy Grower'}],
  strains:[{canonical_name:'Cultivar A',aliases:'Former Cultivar'}],
  redirects:[{retailer_id:1,source_key:'an-old-license'}],
  entityAliases:[{entity_type:'brand',observed_name:'Other Alias',canonical_name:'Named Cultivator'}],
  offers:[fresh],
};

test('White Label is a verified brand tag independent of ownership', () => {
  const data = mergeCatalog(snapshot, {
    ...base,
    brands: [
      {...base.brands[0], white_label_status:'Yes', sea_status:'Yes'},
      {canonical_name:'Visible Grower', white_label_status:'Unknown', corporate_tag:'Yes'},
    ],
  });
  const tags = new Map(data.business_tags.brands.map(row => [row.name, row.verified_tags]));
  assert.deepEqual(tags.get('Named Cultivator'), ['SEA','White Label']);
  assert.deepEqual(tags.get('Visible Grower'), ['Corporate']);
  assert.ok(data.catalog.every(offer => offer.category === 'Flower'));
  assert.ok(data.business_tags.retailers.every(row => !row.verified_tags?.includes('White Label')));

  const updated = mergeCatalog(data, {
    ...base, brands:[{...base.brands[0], white_label_status:'No'}],
  });
  const brand = updated.business_tags.brands.find(row => row.name === 'Named Cultivator');
  assert.deepEqual(brand.verified_tags, ['SEA']);
});

test('each entity excludes its archived and scanned offers and keeps unrelated offers', () => {
  for (const type of ['brands','retailers','strains']) {
    const edited = {...base,[type]:base[type].map((row,i)=>({...row,do_not_publish:i===0?1:0}))};
    const data = mergeCatalog(snapshot,edited);
    assert.deepEqual(data.catalog.map(row=>row.id),['b'],type);
    assert.equal(data.manifest.listings,1);
    assert.equal(data.catalog.reduce((value,row)=>value+row.price/row.package_g,0)/data.catalog.length,20);
    if (type==='brands') assert.deepEqual(data.brands.map(row=>row.name),['Visible Grower']);
    if (type==='retailers') assert.deepEqual(data.business_tags.retailers.map(row=>row.id),['location-b']);
    if (type==='strains') assert.deepEqual(data.strain_genetics.map(row=>row.strain),['Cultivar B']);
  }
});

test('restoring one tag does not override another, and the internal scanner retains the rows', () => {
  const edited={...base,brands:base.brands.map(row=>({...row,do_not_publish:1})),
    strains:base.strains.map(row=>({...row,do_not_publish:1}))};
  assert.deepEqual(mergeCatalog(snapshot,edited).catalog.map(row=>row.id),['b']);
  assert.deepEqual(mergeCatalog(snapshot,{...edited,brands:base.brands}).catalog.map(row=>row.id),['b']);
  assert.deepEqual(mergeCatalog(snapshot,{...edited,includeUnpublished:true}).catalog.map(row=>row.id),['a','b','scan-a']);
  assert.deepEqual(mergeCatalog(snapshot,base).catalog.map(row=>row.id),['a','b','scan-a']);
});

test('master-card publication uses merged records and sends unmatched listings to reconciliation', () => {
  const missing = [];
  const strict = {missing: row => missing.push(row)};
  const data = mergeCatalog(snapshot, {...base, masterCards: strict});
  assert.deepEqual(data.catalog.map(row => [
    row.id, row.retailer_id, row.brand, row.master_strain, row.master_identity,
  ]), [
    ['a', 'location-a', 'Named Cultivator', 'Cultivar A', true],
    ['scan-a', 'location-a', 'Named Cultivator', 'Cultivar A', true],
  ]);
  assert.deepEqual(missing.map(row => [row.offer.id, row.strainName, row.brandName]),
    [['b', 'Cultivar B', 'Visible Grower']]);
  const reconciled = mergeCatalog(snapshot, {...base,
    brands: [...base.brands, {canonical_name: 'Visible Grower'}],
    strains: [...base.strains, {canonical_name: 'Cultivar B'}], masterCards: {}});
  assert.deepEqual(reconciled.catalog.map(row => row.id), ['a', 'b', 'scan-a']);
  for (const entity of ['retailers', 'brands', 'strains']) {
    assert.deepEqual(mergeCatalog(snapshot, {...base, [entity]: [], masterCards: {}}).catalog, []);
  }
});

test('legacy location links use the correct store and edibles stay out of both publication and review', () => {
  const archived = {...snapshot.catalog[0], retailer_id: '', retailer: 'Pot Mamas — Mendota Heights',
    url: 'https://shop.pot-mamas.com/mendota-heights/'};
  const gummyGas = {...archived, id: 'gummy-gas', strain: 'Gummy Gas', product_name: 'Gummy Gas Flower'};
  const gummy = {...archived, id: 'gummy', category: 'Edible', strain: 'Fruit Chews'};
  const menuGummy = {...archived, id: 'category-url', url: 'https://example.com/rec/low-potency-edibles/pdp/fruit-gummies/abc'};
  const mislabeledGummy = {...archived, id: 'mislabeled-edible', product_name: 'Fruit Gummies 10 mg'};
  const sibling = {...archived, id: 'wrong-url', url: 'https://shop.pot-mamas.com/edina/'};
  const scannedGummy = {...fresh, source_url: 'https://example.com/products/cola', public_json: JSON.stringify({
    id: 'scanned-gummy', store_id: 'DIS-L25-000045-02-AUR', retailer: 'Pot Mamas', product_form: 'THC Beverage',
    brand: 'Legacy Grower', strain: 'Cola', product_name: 'Cola', category: 'Concentrates', package_g: 3.5,
  })};
  const missing = [];
  const {catalog} = mergeCatalog({...snapshot, catalog: [archived, gummyGas, gummy, menuGummy, mislabeledGummy, sibling]}, {
    ...base,
    offers: [scannedGummy],
    strains: [...base.strains, {canonical_name: 'Gummy Gas'}],
    retailers: [{id: 1, license_id: 'DIS-L25-000045-01-AUR', display_name: 'Pot Mamas'},
      {id: 2, license_id: 'DIS-L25-000045-02-AUR', display_name: 'Pot Mamas'}],
    masterCards: {missing: ({offer}) => missing.push(offer.id)},
  });
  assert.deepEqual(catalog.map(row => [row.id, row.retailer_id, row.master_strain]), [
    ['a', 'DIS-L25-000045-02-AUR', 'Cultivar A'],
    ['gummy-gas', 'DIS-L25-000045-02-AUR', 'Gummy Gas'],
  ]);
  assert.deepEqual(missing, ['wrong-url']);
});

test('scanner reconciliation creates brand cards but never turns menu names into master strains', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE catalog_entity_deletions(entity_type TEXT, entity_key TEXT COLLATE NOCASE, aliases TEXT);
    CREATE TABLE strains(canonical_name TEXT UNIQUE COLLATE NOCASE, review_status TEXT, raw_json TEXT);
    CREATE TABLE brands(canonical_name TEXT UNIQUE COLLATE NOCASE, research_status TEXT, raw_json TEXT);
    CREATE TABLE review_queue(entity_type TEXT, entity_key TEXT, reason TEXT, payload_json TEXT);
    INSERT INTO strains VALUES ('Cultivar A', 'Source profile reviewed', '{}');
  `);
  const prepare = (sql, params = []) => ({sql, params,
    bind: (...params) => prepare(sql, params), all: () => ({results: db.prepare(sql).all(...params)})});
  const batch = async statements => statements.map(({sql, params}) => {
    if (sql.includes('FROM price_observations p')) {
      return {results: snapshot.catalog.map(row => ({...fresh,
        offer_key: 'scanner:' + row.id, retailer_key: row.retailer_id, source_url: row.url,
        public_json: JSON.stringify({...row, store_id: row.retailer_id, product_name: row.strain}),
      }))};
    }
    if (sql.startsWith('SELECT source_key, license_id')) return {results: base.retailers};
    for (const table of ['strains', 'brands']) {
      if (sql.startsWith('SELECT canonical_name, aliases') && sql.includes('FROM ' + table)) {
        return {results: db.prepare('SELECT * FROM ' + table).all()};
      }
    }
    if (sql.startsWith('INSERT')) return {meta: db.prepare(sql).run(...params)};
    return {results: []};
  });
  const env = {CATALOG_DB: {prepare, batch}, ASSETS: {fetch: async () => Response.json(snapshot)}};
  const run = async (dryRun = false) => (await reconcileMasterCards(new Request(url), env, {dryRun, checkedAt: fresh.observed_at})).json();
  assert.equal((await run(true)).created, 0);
  assert.equal((await run()).created, 2);
  assert.equal((await run()).created, 0);
  assert.deepEqual(db.prepare('SELECT canonical_name, review_status FROM strains').all().map(Object.values),
    [['Cultivar A', 'Source profile reviewed']]);
  assert.deepEqual(db.prepare('SELECT canonical_name FROM brands ORDER BY canonical_name').all().map(Object.values),
    [['Named Cultivator'], ['Visible Grower']]);
});

test('linked product IDs and legacy alias candidates are checked before publication', () => {
  const edited={...base,strains:[{canonical_name:'Unrelated Display Name',do_not_publish:1}],
    blockedProducts:[{source_key:'scanner:scan-a'}]};
  assert.deepEqual(mergeCatalog(snapshot,edited).catalog.map(row=>row.id),['a','b']);
  const rules=publicationRules({...base,brands:base.brands.map(row=>({...row,do_not_publish:1})),
    legacyBrands:snapshot.brands});
  assert.equal(rules.offerHidden({advertised_brand:'Other Alias'}),true);
  assert.equal(rules.offerHidden({advertised_brand:'Visible Grower'}),false);
});

test('publication exclusions preserve archived monthly aggregates and external references', () => {
  const external = {source: 'External report', url: 'https://example.com/reference', price_per_gram: 12};
  const unreviewed = {source: 'MNtrees matched market median', price_per_gram: 9};
  const archived = {...unreviewed, archived_aggregate: true};
  const path = '/data/market-price-monthly.json';
  const monthly = {observations: [external, unreviewed, archived]};
  assert.equal(filterMarketHistory(path, monthly, 0), monthly);
  assert.deepEqual(filterMarketHistory(path, monthly, 1).observations, [external, archived]);

  const saved = JSON.parse(readFileSync(new URL('../../data/market-price-monthly.json', import.meta.url)));
  const flower = filterMarketHistory(path, saved, 1).observations.filter(row =>
    row.category === 'Flower' && /^2026-(08|09|10)$/.test(row.month));
  assert.deepEqual(flower.map(row => [row.month, row.price_per_gram]), [
    ['2026-08', 13.71], ['2026-09', 14.28], ['2026-10', 12.57],
  ]);
  assert.deepEqual(filterMarketHistory('/data/market-price-history.json',{days:{saved:1},version:1},1),{days:{},version:1});
});

test('migration defaults old records to publish, preserves scanner upserts, and invalidates revision', () => {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE brands(id INTEGER PRIMARY KEY,canonical_name TEXT UNIQUE,aliases TEXT,research_status TEXT,raw_json TEXT,updated_at TEXT);
    CREATE TABLE retailers(id INTEGER PRIMARY KEY,source_key TEXT,license_id TEXT,display_name TEXT,address TEXT,aliases TEXT);
    CREATE TABLE strains(id INTEGER PRIMARY KEY,canonical_name TEXT,aliases TEXT);
    CREATE TABLE products(source_key TEXT PRIMARY KEY,brand_id INTEGER,retailer_id INTEGER,canonical_strain_id INTEGER);
    CREATE TABLE entity_aliases(entity_type TEXT, observed_name TEXT, canonical_name TEXT, action TEXT);
    INSERT INTO brands VALUES (1,'Named Cultivator','Legacy Grower','needs_review','{}',NULL);
    INSERT INTO products VALUES ('scanner:test',1,NULL,NULL);`);
  db.exec(readFileSync(new URL('../../migrations/catalog_publication.sql',import.meta.url),'utf8'));
  const state=()=>db.prepare(publicationState).get();
  assert.deepEqual([...Object.values(state())],[0,0]);
  db.exec('UPDATE brands SET do_not_publish=1 WHERE id=1');
  const scan=JSON.parse(readFileSync(new URL('../../src/scanner-entity-queries.json',import.meta.url),'utf8'));
  const insert=Object.values(scan).find(q=>q.sql.startsWith('INSERT INTO brands')&&q.sql.includes('ON CONFLICT'));
  db.prepare(insert.sql).run('Named Cultivator','{"source":"scanner"}');
  assert.deepEqual([...Object.values(state())],[1,1]);
  assert.equal(db.prepare('SELECT do_not_publish FROM brands').get().do_not_publish,1);
  assert.equal(db.prepare('SELECT brand_id FROM products').get().brand_id,1);
  assert.throws(()=>db.exec('UPDATE brands SET do_not_publish=2'));
  db.exec('UPDATE brands SET do_not_publish=0 WHERE id=1');
  assert.deepEqual([...Object.values(state())],[2,0]);
  db.exec(`CREATE TABLE admin_audit_log(id INTEGER PRIMARY KEY, entity_type TEXT,entity_key TEXT,action TEXT,before_json TEXT,after_json TEXT);
    INSERT INTO admin_audit_log VALUES (1,'strains','2','delete','{"source":{"canonical_name":"Former Name","aliases":"Former Alias"}}',NULL);`);
  db.exec(readFileSync(new URL('../../migrations/catalog_master_cards.sql',import.meta.url),'utf8'));
  db.exec("UPDATE brands SET canonical_name='Edited Cultivator' WHERE id=1");
  db.exec('DELETE FROM brands WHERE id=1');
  assert.deepEqual([...Object.values(state())],[4,0]);
  const deleted = db.prepare('SELECT entity_type, entity_key, aliases FROM catalog_entity_deletions ORDER BY entity_type, entity_key').all();
  assert.deepEqual(deleted.map(Object.values), [
    ['brand', 'Edited Cultivator', 'Legacy Grower'], ['brand', 'Named Cultivator', null],
    ['strain', 'Former Name', 'Former Alias'],
  ]);
});

test('warm catalog reads skip D1 and refresh promptly after a publication or retirement', async t => {
  let revision = 0;
  let checkedAt = fresh.observed_at;
  let linkRevision = 0;
  let reads = 0;
  let time = 0;
  const next = '2026-12-05T21:00:00+00:00';
  const cache = new Map();
  const oldCaches = globalThis.caches;
  t.after(() => {
    if (oldCaches) globalThis.caches = oldCaches;
    else delete globalThis.caches;
  });
  globalThis.caches = {default: {
    match: async key => {
      const entry = cache.get(key.url);
      if (entry && entry.expires > time) return entry.response.clone();
    },
    put: async (key, response) => {
      const ttl = Number(response.headers.get('Cache-Control').match(/max-age=(\d+)/)[1]);
      cache.set(key.url, {response: response.clone(), expires: time + ttl});
    },
  }};
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE price_observations(product_key, retailer_key, observed_at, price_cents, source_url, raw_json);
    CREATE TABLE scanner_offers(offer_key, retailer_key, observed_at, price_cents, source_url, public_json);
  `);
  const ledger = db.prepare('INSERT INTO price_observations VALUES (?, ?, ?, ?, ?, ?)');
  const scanner = db.prepare('INSERT INTO scanner_offers VALUES (?, ?, ?, ?, ?, ?)');
  const insert = (offer, previousPrice, nextPrice) => {
    const row = JSON.parse(offer.public_json);
    ledger.run(offer.offer_key, offer.retailer_key, fresh.observed_at, previousPrice, offer.source_url,
      JSON.stringify({offer: row}));
    if (nextPrice) {
      ledger.run(offer.offer_key, offer.retailer_key, next, nextPrice, offer.source_url,
        JSON.stringify({offer: row}));
    }
    scanner.run(offer.offer_key, offer.retailer_key, nextPrice ? next : fresh.observed_at,
      nextPrice ?? previousPrice, offer.source_url, offer.public_json);
  };
  insert(fresh, 3500, 4000);
  insert({...fresh, offer_key: 'scanner:scan-b', retailer_key: 'location-b', source_url: url + '/scan-b',
    public_json: JSON.stringify({...snapshot.catalog[1], id: 'scan-b', store_id: 'location-b',
      product_name: 'Cultivar B'})}, 4500);
  const prepare = (sql, params = []) => ({sql, params, bind: (...params) => prepare(sql, params)});
  const env = {CATALOG_DB: {prepare, batch: async queries => queries.map(({sql, params}) => {
    reads++;
    if (sql.includes('max(rowid)')) return {results: [{revision: linkRevision}]};
    if (sql === 'SELECT url_key FROM scanner_retired_links') return {results: linkRevision
      ? [{url_key: fresh.source_url}] : []};
    if (sql.includes('has_hidden')) return {results: [{revision}]};
    if (sql.includes('FROM scanner_public_status')) return {results: [{checked_at: checkedAt}]};
    if (sql.startsWith('SELECT canonical_name') && sql.includes('FROM brands')) {
      return {results: base.brands.map(row => ({...row, do_not_publish: revision === 1 ? 1 : 0}))};
    }
    if (sql.startsWith('SELECT source_key, license_id')) return {results: base.retailers};
    if (sql.includes('FROM catalog_retailer_redirects')) return {results: base.redirects};
    if (sql.includes('FROM entity_aliases')) return {results: base.entityAliases};
    if (sql.includes('FROM price_observations p')) return {results: db.prepare(sql).all(...params)};
    return {results: []};
  })}, ASSETS: {fetch: async () => Response.json(snapshot)}};
  const requestCatalog = async (init = {}) => {
    const pending = [];
    const response = await worker.fetch(new Request(url + '/data/catalog.json', init), env,
      {waitUntil: promise => pending.push(promise)});
    await Promise.all(pending);
    return response;
  };
  const read = async () => {
    const response = await requestCatalog();
    return (await response.json()).map(row => [row.id, row.price]);
  };
  const initial = await requestCatalog();
  assert.deepEqual((await initial.json()).map(row => [row.id, row.price]), [['scan-a', 35], ['scan-b', 45]]);
  const etag = initial.headers.get('ETag');
  assert.ok(etag);
  const initialReads = reads;
  const warm = await requestCatalog({headers: {'If-None-Match': etag}});
  assert.equal(warm.status, 304);
  assert.equal(await warm.text(), '');
  assert.equal(warm.headers.get('X-MNtrees-Catalog-Cache'), 'HIT');
  assert.equal(warm.headers.get('X-MNtrees-Catalog-State'), 'HIT');
  const head = await requestCatalog({method: 'HEAD'});
  assert.equal(head.headers.get('ETag'), etag);
  assert.equal(await head.text(), '');
  assert.equal(reads, initialReads);
  const preview = await liveCatalog(new Request(url + '/data/catalog.json'), env, {checkedAt: next});
  assert.deepEqual((await preview.json()).map(row => [row.id, row.price]), [['scan-a', 40]]);
  revision = 1;
  time += 15;
  const changed = await requestCatalog({headers: {'If-None-Match': etag}});
  assert.notEqual(changed.headers.get('ETag'), etag);
  assert.deepEqual((await changed.json()).map(row => row.id), ['scan-b']);
  revision = 2;
  time += 15;
  assert.deepEqual(await read(), [['scan-a', 35], ['scan-b', 45]]);
  checkedAt = next;
  time += 15;
  assert.deepEqual(await read(), [['scan-a', 40]]);
  linkRevision = 1;
  time += 15;
  assert.deepEqual(await read(), []);
  assert.equal(db.prepare('SELECT count(*) n FROM price_observations').get().n, 3);
});

test('a withheld product page cannot reappear under an alternate scanner brand', () => {
  const shared=url+'/products/same-variant';
  const archived={...snapshot.catalog[0],url:shared,reviewed_identity:true};
  const listed={...snapshot,catalog:[archived,snapshot.catalog[1]]};
  const alternate={...fresh,source_url:shared,retailer_key:'location-a',public_json:JSON.stringify({
    ...archived,id:'new-id',store_id:'location-a',brand:'Another brand',reviewed_identity:false,
  })};
  const edited={...base,offers:[alternate],brands:base.brands.map(row=>({...row,do_not_publish:1}))};
  assert.deepEqual(mergeCatalog(listed,edited).catalog.map(row=>row.id),['b']);
  assert.deepEqual(mergeCatalog(listed,{...edited,brands:base.brands}).catalog.map(row=>row.id),['a','b']);
});

test('Buds is deli flower, not a brand; recover only explicit brand evidence and keep unknowns visible', () => {
  const generic = { ...snapshot.catalog[0], brand:'Buds', brand_family:'Buds', product_name:'Cultivar A' };
  const actual = { ...generic, id:'named', url:url+'/named', product_name:'Buds | Named Cultivator | Cultivar A | 3.5g' };
  const reviewed = { ...generic, id:'reviewed', url:url+'/reviewed', menu_brand:'Named Cultivator', reviewed_identity:true };
  const merelySameStrain = { ...generic, id:'other', url:url+'/other', brand:'Named Cultivator' };
  const missing = [];
  const result = mergeCatalog({...snapshot, catalog:[generic,actual,reviewed,merelySameStrain],
    brands:[...snapshot.brands,{name:'Buds'}]}, {...base, offers:[],
    brands:[...base.brands,{canonical_name:'Buds'}], masterCards:{missing: row=>missing.push(row)}});
  assert.deepEqual(result.catalog.map(row=>[row.id,row.brand,row.product_variant||'']), [
    ['a','Brand not confirmed','Deli Style'],['named','Named Cultivator','Deli Style'],
    ['reviewed','Named Cultivator','Deli Style'],['other','Named Cultivator','Deli Style'],
  ]);
  assert.ok(!result.brands.some(row=>row.name==='Buds'||row.name==='Brand not confirmed'));
  assert.deepEqual(missing.map(row=>[row.offer.id,row.brandName]),[['a','']]);
  const currentOnly = mergeCatalog({...snapshot,catalog:[generic]}, {...base,offers:[],liveOnly:true,masterCards:{}});
  assert.deepEqual(currentOnly.catalog,[]);
});

test('Anoka-style Buds title fields preserve reported brands and publish unconfirmed deli flower', () => {
  const observed = (id, title, strain, brand) => ({...fresh,offer_key:'scanner:'+id,retailer_key:'location-a',
    source_url:url+'/'+id,public_json:JSON.stringify({id,store_id:'location-a',retailer:'Example — A',
      product_name:title,strain,brand,category:'Flower',package_g:3.5,observed_brand:brand})});
  const data = mergeCatalog(snapshot,{...base,liveOnly:true,masterCards:{},offers:[
    observed('unknown','Cultivar A | Buds | 3.5g','Cultivar A',''),
    observed('missing','Cultivar A | Buds | 3.5g','',''),
    observed('named','Cultivar A | Buds | 3.5g','Cultivar A','Named Cultivator'),
    observed('other','Named Cultivator | Buds | Cultivar A','','Named Cultivator'),
    observed('notdeli','Cultivar A | Flower | 3.5g','Cultivar A','Named Cultivator'),
  ]});
  assert.deepEqual(data.catalog.map(row=>[row.id,row.master_strain,row.brand,row.product_variant||'']),[
    ['unknown','Cultivar A','Brand not confirmed','Deli Style'],
    ['missing','Cultivar A','Brand not confirmed','Deli Style'],
    ['named','Cultivar A','Named Cultivator','Deli Style'],
    ['other','Cultivar A','Named Cultivator','Deli Style'],
    ['notdeli','Cultivar A','Named Cultivator',''],
  ]);
});
