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
