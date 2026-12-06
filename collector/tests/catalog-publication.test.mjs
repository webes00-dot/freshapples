import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { mergeCatalog } from '../../src/live-catalog.js';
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

test('linked product IDs and legacy alias candidates are checked before publication', () => {
  const edited={...base,strains:[{canonical_name:'Unrelated Display Name',do_not_publish:1}],
    blockedProducts:[{source_key:'scanner:scan-a'}]};
  assert.deepEqual(mergeCatalog(snapshot,edited).catalog.map(row=>row.id),['a','b']);
  const rules=publicationRules({...base,brands:base.brands.map(row=>({...row,do_not_publish:1})),
    legacyBrands:snapshot.brands});
  assert.equal(rules.offerHidden({advertised_brand:'Other Alias'}),true);
  assert.equal(rules.offerHidden({advertised_brand:'Visible Grower'}),false);
});

test('untraceable old market aggregates are withheld while an exclusion is active', () => {
  const external={source:'External report',url:'https://example.com/reference',price_per_gram:12};
  const monthly={observations:[external,{source:'MNtrees matched market median',price_per_gram:9}]};
  assert.equal(filterMarketHistory('/data/market-price-monthly.json',monthly,0),monthly);
  assert.deepEqual(filterMarketHistory('/data/market-price-monthly.json',monthly,1).observations,[external]);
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
});

test('catalog edge cache keys change immediately when a publication setting changes', async () => {
  let revision=0;
  const cache=new Map();
  globalThis.caches={default:{
    match:async key=>cache.get(key.url)?.clone(),
    put:async (key,response)=>cache.set(key.url,response.clone()),
  }};
  const env={CATALOG_DB:{prepare:sql=>({sql}),batch:async queries=>queries.map(({sql})=>{
    if (sql.includes('max(rowid)')) return {results:[{revision:0}]};
    if (sql.includes('has_hidden')) return {results:[{revision,has_hidden:revision===1?1:0}]};
    if (sql.startsWith('SELECT canonical_name')&&sql.includes('FROM brands')) {
      return {results:base.brands.map(row=>({...row,do_not_publish:revision===1?1:0}))};
    }
    return {results:[]};
  })},ASSETS:{fetch:async()=>Response.json(snapshot)}};
  const read=async()=> {
    const pending=[];
    const response=await worker.fetch(new Request(url+'/data/catalog.json'),env,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending);
    return {rows:await response.json(),cache:response.headers.get('X-MNtrees-Catalog-Cache')};
  };
  assert.deepEqual((await read()).rows.map(row=>row.id),['a','b']);
  assert.equal((await read()).cache,'HIT');
  revision=1;
  assert.deepEqual((await read()).rows.map(row=>row.id),['b']);
  assert.equal((await read()).cache,'HIT');
  revision=2;
  assert.deepEqual((await read()).rows.map(row=>row.id),['a','b']);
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
