import {readFileSync} from 'node:fs';
import catalogModel from '../catalog-model.js';
import {offerQuality} from '../src/offer-quality.js';

const [baselinePath, scannerPath] = process.argv.slice(2);
if (!baselinePath || !scannerPath) throw Error('Usage: node scripts/audit_offer_quality.mjs CATALOG_JSON SCANNER_D1_JSONL');

const metrics = {};
const held = [];
function audit(source, key, offer, evidence) {
  const metric = metrics[source] ??= {examined:0, held:0, reasons:{}, ounce_conflicts:0};
  const establishedGrams = catalogModel.northparkPrerollPack(offer)?.nominal_g ??
    (catalogModel.halfGramFivePack(offer) ? 2.5 : catalogModel.renderedDecimalWeight(offer) ?? offer.package_g);
  const result = offerQuality({...offer, package_g:establishedGrams});
  metric.examined++;
  if (!result.reasons.length) return;
  metric.held++;
  for (const reason of result.reasons) metric.reasons[reason] = (metric.reasons[reason] ?? 0) + 1;
  if (result.reasons.includes('conflicting_package_weight') && /(?:\d\s*[/⁄]\s*\d|[¼½¾⅛⅜⅝⅞])\s*(?:oz|ounce)/i
    .test([offer.raw_source?.weight_label,offer.weight_source,offer.raw_source?.title,
      offer.raw_scanned_product_name,offer.product_name].filter(Boolean).join(' '))) metric.ounce_conflicts++;
  held.push({key, source, reasons:result.reasons, offer:evidence});
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
for (const offer of baseline.catalog ?? baseline) audit('baseline', 'baseline:' + offer.id, offer, offer);
const rows = readFileSync(scannerPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
for (const row of rows) {
  const offer = JSON.parse(row.public_json);
  audit('scanner', row.offer_key + ':' + row.observed_at, {...offer, price_cents:row.price_cents},
    {...offer, price_cents:row.price_cents, checked_at:row.observed_at, url:row.source_url});
}
process.stdout.write(JSON.stringify({metrics, held}, null, 2) + '\n');
