import {readFileSync, writeFileSync} from 'node:fs';
import {retailerClosure, withRetailerClosure} from '../src/retailer-closures.js';
import {isExcludedOffer} from '../src/offer-exclusions.js';
import {offerQuality} from '../src/offer-quality.js';
import catalogModel from '../catalog-model.js';

function update(filename, transform) {
  const path = new URL('../dist/data/' + filename, import.meta.url);
  const current = JSON.parse(readFileSync(path, 'utf8'));
  const updated = transform(current);
  if (JSON.stringify(current) !== JSON.stringify(updated)) {
    writeFileSync(path, JSON.stringify(updated) + '\n');
  }
}

const active = rows => rows.flatMap(row => {
  if (retailerClosure(row) || isExcludedOffer(row)) return [];
  const grams = catalogModel.northparkPrerollPack(row)?.nominal_g ??
    (catalogModel.halfGramFivePack(row) ? 2.5 : catalogModel.renderedDecimalWeight(row) ?? row.package_g);
  const result = offerQuality({...row, package_g: grams});
  return result.reasons.length ? [] : [{...row, package_g: result.grams ?? row.package_g}];
});
update('site-data.json', snapshot => ({
  ...snapshot, catalog: active(snapshot.catalog), retailers: snapshot.retailers.map(withRetailerClosure),
}));
update('catalog.json', active);
update('retailer_locations.json', retailers => retailers.map(withRetailerClosure));
update('review_candidates.json', data => ({
  ...data, candidates: data.candidates.filter(row => !retailerClosure({...row, url: row.source_category_url})),
}));
