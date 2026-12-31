import policy from '../config/offer-quality.json' with { type: 'json' };

const number = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const quantity = `(?:${number}\\s*/\\s*${number}|${number})`;
const mass = `(${quantity})\\s*(grams?|gms?|g|ounces?|oz)\\b`;
const fractions = {'¼':'1/4','½':'1/2','¾':'3/4','⅛':'1/8','⅜':'3/8','⅝':'5/8','⅞':'7/8'};

function textOf(value) {
  return String(value ?? '').replace(/[¼½¾⅛⅜⅝⅞]/g, value => fractions[value]).replace(/⁄/g, '/');
}

function gramsOf(amount, unit) {
  const [numerator, denominator = 1] = amount.split('/').map(Number);
  const value = numerator / denominator;
  const grams = /^(?:oz|ounce)/i.test(unit) ? (policy.nominalOunces[String(value)] ?? value * 28.349523125) : value;
  return Number.isFinite(grams) && grams > 0 && grams <= policy.maxPackageGrams ? Number(grams.toFixed(5)) : null;
}

export function explicitWeight(value, label = false) {
  const text = textOf(value);
  if (label) {
    const match = text.match(new RegExp(`^\\s*${mass}\\.?\\s*$`, 'i'));
    if (match) return {grams: gramsOf(match[1], match[2]), ambiguous: false};
  }
  const packPatterns = [
    [new RegExp(`(?<![\\w./])([2-9]|[1-9]\\d)\\s*(?:x|×)\\s*${mass}`, 'gi'), 1, 2, 3],
    [new RegExp(`(?<![\\w./])${mass}\\s*(?:x|×)\\s*([2-9]|[1-9]\\d)\\b`, 'gi'), 3, 1, 2],
    [new RegExp(`(?<![\\w./])([2-9]|[1-9]\\d)\\s*(?:pk|pack|ct|count)\\b[^0-9]{0,12}${mass}\\s*(?:ea\\b|each\\b|per\\s+(?:roll|unit)\\b)`, 'gi'), 1, 2, 3],
  ];
  const sizes = [];
  for (const [pattern,count,amount,unit] of packPatterns) {
    for (const match of text.matchAll(pattern)) {
      const per = gramsOf(match[amount], match[unit]);
      if (!per || per * Number(match[count]) > policy.maxPackageGrams) return {grams:null, ambiguous:true};
      sizes.push({start:match.index,end:match.index+match[0].length,grams:Number((per * Number(match[count])).toFixed(5))});
    }
  }
  const matches = [...text.matchAll(new RegExp(`(?<![\\w./])${mass}`, 'gi'))];
  for (const match of matches) {
    if (sizes.some(size => size.start <= match.index && match.index < size.end)) continue;
    const grams = gramsOf(match[1], match[2]);
    if (grams === null) return {grams:null, ambiguous:true};
    sizes.push({start:match.index,end:match.index+match[0].length,grams});
  }
  const distinct = [...new Set(sizes.map(size => size.grams))];
  return {grams:distinct.length === 1 ? distinct[0] : null, ambiguous:distinct.length > 1};
}

export function observedCategory(offer) {
  if (offer.category) return offer.category;
  const title = String(offer.product_name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  if (/\b(gumm(?:y|ies)|edibles?|beverages?|chocolates?|tinctures?|topicals?)\b/.test(title)) return 'Other';
  if (/\b(pre ?rolls?|joints?|blunts?)\b/.test(title)) return 'Preroll';
  if (/\b(vapes?|cartridges?|carts?|disposables?)\b/.test(title)) return 'Vape';
  if (/\b(rosin|resin|concentrates?|hash|wax|shatter|badder)\b/.test(title)) return 'Concentrates';
  return /\b(flower|buds?)\b/.test(title) ? 'Flower' : '';
}

const edible = /\b(?:edibles?|gumm(?:y|ies)|chocolates?|beverages?|drinks?|soft chews?|cookies?|brownies?)\b/i;
const edibleMenuCategory = /^(?:(?:low-potency|thc|hemp|infused)-)*(?:edibles?|gummies|beverages?|chocolate|drinks?)$/i;

export function isEdibleOffer(offer) {
  if ([offer.category, offer.source_category, offer.product_form].some(value =>
    edible.test(String(value ?? '').replace(/[-_]/g, ' ')))) return true;
  const title = [offer.product_name, offer.raw_scanned_product_name, offer.raw_source?.title].join(' ');
  if (edible.test(title) && /\d+(?:\.\d+)?\s*mg\b/i.test(title)) return true;
  return [offer.url, offer.source_category_url].some(value => {
    try {
      const segments = new URL(value).pathname.split('/').filter(Boolean);
      const boundary = segments.findIndex(part => /^(?:pdp|product|products)$/i.test(part));
      return (boundary === -1 ? segments : segments.slice(0, boundary)).some(part => edibleMenuCategory.test(part));
    } catch {
      return false;
    }
  });
}

function categoryKey(value) {
  const name = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (['flower','infusedflower','deliflower','delistyleflower'].includes(name)) return 'flower';
  if (['preroll','prerolls','infusedpreroll','infusedprerolls'].includes(name)) return 'preroll';
  if (['vape','vapes','vapescartridges','vapescarts','cartridge','cartridges'].includes(name)) return 'vape';
  if (['concentrate','concentrates','extract','extracts'].includes(name)) return 'concentrate';
  return '';
}

function numeric(value) {
  return (typeof value === 'number' || (typeof value === 'string' && /^\d*(?:\.\d+|\d)$/.test(value.trim())))
    && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Altitude's structured Dutchie options say 7 g for these exact jars.
// Its Weedmaps titles and Highnorth's matching Verist Fields SKUs both say 1 g.
// https://weedmaps.com/dispensaries/altitude-dispensary/concentrates/solventless
// https://highnorthcg.dispensary.shop/rec/menu
const altitudeRosinVariants = new Map([
  ['6b301eaa1d35410023de1c4c:7g', 'VALLEY FROST LIVE ROSIN - VERIST FIELDS'],
  ['6b301eaa1d35410023de1c4b:7g', 'PRAIRIE TRAILS CURED ROSIN - VERIST FIELDS'],
]);

function correctAltitudeRosinWeight(offer, category, stored, label) {
  const title = altitudeRosinVariants.get(offer.source_id);
  return Boolean(title) && category === 'concentrate'
    && (offer.store_id || offer.retailer_id) === 'MICRO-L25-001295-01-AUR'
    && offer.source_method === 'dutchie_menu'
    && (stored === 7 || stored === 1) && label.grams === 7
    && offer.product_name === title
    ? 1 : null;
}

export function offerQuality(offer) {
  const category = categoryKey(observedCategory(offer));
  const price = numeric(offer.price ?? (offer.price_cents != null ? Number(offer.price_cents) / 100 : null));
  const stored = numeric(offer.package_g);
  if (!category) return {grams:stored, reasons:[]};
  const rawLabel = offer.raw_source?.weight_label ?? offer.weight_source;
  const label = explicitWeight(rawLabel, true);
  const title = explicitWeight(offer.raw_source?.title ?? offer.raw_scanned_product_name ?? offer.product_name);
  const reasons = [];
  // Older offers may lack source weight entirely. A single explicit package in
  // a source title can supply the weight, but price alone cannot.
  const corrected = correctAltitudeRosinWeight(offer, category, stored, label);
  const grams = corrected ?? stored ?? label.grams ?? title.grams;
  if (offer.package_g != null && (stored === null || stored <= 0 || stored > policy.maxPackageGrams)) {
    reasons.push('invalid_package_weight');
  } else if (grams === null) {
    reasons.push('unknown_package_weight');
  }
  if (label.ambiguous || title.ambiguous) reasons.push('ambiguous_package_weight');
  // Allow small differences between exact metric equivalents and menu rounding.
  const close = (value, tolerance = 0.025) => Math.abs(value - grams) <= Math.max(tolerance, 0.025 * grams);
  const sourceTitle = offer.raw_source?.title ?? offer.raw_scanned_product_name ?? offer.product_name;
  const counts = [...new Set([...String(sourceTitle ?? '').matchAll(/(?<![\w.])([2-9]|[1-9]\d)\s*-?\s*(?:pks?|packs?|ct|counts?)\b/gi)]
    .map(match => Number(match[1])))];
  // A title may give a per-roll size and a separate count. When a selected
  // variant already provides the total, that is matching evidence.
  const titleAsPack = category === 'preroll' && counts.length === 1 && title.grams !== null &&
    close(title.grams * counts[0], 0.1);
  const menuEighth = category === 'flower' && [3.5,4].includes(grams) && [3.5,4].includes(title.grams);
  if (grams > 0 && ((corrected === null && label.grams !== null && !close(label.grams)) ||
      (title.grams !== null && !close(title.grams) && !titleAsPack && !menuEighth))) {
    reasons.push('conflicting_package_weight');
  }
  if (!(price > 0)) reasons.push('invalid_price');
  if (price > 0 && grams > 0 && price / grams > policy.maxPricePerGram[category]) {
    reasons.push('implausible_price_per_gram');
  }
  return {grams, reasons};
}
