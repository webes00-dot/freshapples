import test from 'node:test';
import assert from 'node:assert/strict';
import {auditClassification} from '../../scripts/audit-classification.mjs';

const listing = (attributes={}) => ({
  id: 'example', product_name: 'Example', retailer_id: 'retailer-1',
  brand: 'Example Brand', checked_at: '2026-12-03T10:00:00Z', ...attributes,
});

test('reports missing evidence without treating a distillate fallback as verified', () => {
  const row = listing({category:'Concentrates', package_g:0.35, price:10, reviewed_identity:true});
  const result = auditClassification([Object.freeze(row)]);
  assert.deepEqual(result.review[0].flags, ['assumed_extraction', 'assumed_extraction_without_form_evidence']);
  assert.equal(result.before.missing.verified_extract_type, 1);
  assert.equal(result.after.reviewed_identities_preserved, 1);
  assert.equal(result.after.verified_form_inputs_preserved, 0);
  assert.equal(result.before.sha256, result.after.sha256);
  assert.equal(row.category, 'Concentrates');
});

test('distinguishes package count, unit weight and total, with rounded weights accepted', () => {
  const result = auditClassification([
    listing({id:'rounded', product_name:'Example 3 × 0.33g Pre-Roll', category:'Preroll', package_g:1}),
    listing({id:'conflict', product_name:'Example 5 × .5g Pre-Roll', category:'Preroll', package_g:0.5}),
    listing({id:'pack-only', product_name:'Example 3 pk Pre-Roll', category:'Preroll', package_g:1}),
  ]);
  assert.equal(result.after.flags.package_weight_conflict, 1);
  assert.equal(result.after.flags.multipack_unit_weight_missing, 1);
  assert.deepEqual(result.review.find(r=>r.id==='conflict').weight, {
    advertised_quantities:[5], advertised_unit_g:[0.5], calculated_total_g:2.5, recorded_total_g:0.5,
  });
  assert.ok(!result.review.some(r=>r.id==='rounded'));
});

test('checks promotion components without treating Buy 3 terms as package quantity', () => {
  const result = auditClassification([
    listing({id:'sale', product_name:'OFFER BUY 3 Example Pre-Roll', price:30, price_selection:'sale'}),
    listing({id:'invalid', regular_price:20, promotional_price:30, price:25, price_selection:'sale'}),
  ]);
  assert.deepEqual(result.review[0].weight.advertised_quantities, []);
  assert.deepEqual(result.review[0].price, {observed:30, regular:null, promotional:null, selection:'sale'});
  assert.deepEqual(result.review[1].flags, ['observed_sale_price_conflict','promotion_exceeds_regular_price']);
});

test('flags contradictory repeated scans without changing reviewed or verified fields', () => {
  const url = 'https://shop.example/rec/flower/pdp/name/v/source-1';
  const records = [
    listing({id:'reviewed', url, category:'Preroll', verified_product_form:'Preroll', reviewed_identity:true}),
    listing({id:'next-scan', url, category:'Flower', checked_at:'2026-12-04'}),
    listing({id:'clashing-extract', category:'Vape', product_name:'Rosin and Distillate', verified_extract_type:'Rosin'}),
  ];
  const result = auditClassification(records);
  assert.equal(result.after.repeated_source_groups, 1);
  assert.equal(result.after.flags.stable_source_form_conflict, 2);
  assert.equal(result.after.flags.multiple_extract_terms_review, 1);
  assert.equal(result.after.flags.verified_extraction_disagrees_with_display, 1);
  assert.equal(result.after.verified_form_inputs_preserved, 1);
  assert.equal(result.after.verified_extract_inputs_preserved, 1);
  assert.equal(records[2].verified_extract_type, 'Rosin');
});

test('reports similar cross-form offers but keeps different source product IDs separate', () => {
  const records = [
    listing({id:'first', category:'Concentrates', package_g:0.35, price:10, source_product_id:'id-a'}),
    listing({id:'second', category:'Preroll', package_g:0.35, price:10, source_product_id:'id-b'}),
  ];
  const result = auditClassification(records);
  assert.equal(result.after.repeated_source_groups, 0);
  assert.equal(result.after.flags.possible_cross_form_duplicate, 2);
  assert.equal(result.after.records, 2);
});
