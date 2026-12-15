import titleRules from './menu-title-rules.json' with { type: 'json' };
import strainAliases from './menu-strain-aliases.json' with { type: 'json' };
import catalogModel from '../catalog-model.js';

const normalize = value => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const flowerShopRetailer = 'MICRO-L25-000559-01-AUR';
const flowerShopMetadata = /(?:\(\s*(?:bulk|pre[ -]?pack(?:ed|aged)?)\s*\)|(?:^|\s*[-–—]\s*|\s+)(?:\*+\s*)?shake(?:\s*\*+)?|(?:^|\s*[-–—]\s*)(?:bulk|pre[ -]?pack(?:ed|aged)?|10\s*pk\s+mini)|\s+auto)\s*$/i;

export function flowerShopHeading(value, preroll) {
  let name = String(value ?? '').replace(/&(?:nbsp|#(?:160|32|x(?:a0|20)));/gi, ' ')
    .replace(/^\s*(?:e\s*)?[-–—]\s*/i, '').trim();
  if (preroll) {
    name = name.replace(/^["“]?little\s+sticks?\b["”]?\s*(?:by\s+|[-–—]\s*)?/i, '')
      .replace(/\s*(?:[-–—]\s*)?["“]little\s+sticks?["”]\s*$/i, '').trim();
  }
  let previous;
  do {
    previous = name;
    name = name.replace(flowerShopMetadata, '').replace(/\s*[-–—]+\s*$/, '').trim();
  } while (name !== previous);
  return name;
}

const leadingForm = /^(?:(?:\d+\s*\/\s*\d+|\d*\.?\d+)\s*g(?:rams?)?\s+)?(?:(?:thc\s+)?(?:vape cartridge|vape pen|disposable)(?:\s+with battery)?|(?:cured|live|hash)\s+(?:resin|rosin)|select grind)\b/i;
const trailingForm = /\s+(?:(?:\d+\s*\/\s*\d+|\d*\.?\d+)\s*g(?:m|rams?)?(?:\s+.*)?|(?:(?:cured|live|hash)\s+)?(?:resin|rosin|distillate)(?:\s+(?:\d*\.?\d+\s*g\b.*|all[- ]in[- ]one\b.*|vape\b.*|disposable\b.*))?|(?:flower|vape(?:\s+cartridge)?|disposable|pre[- ]?rolls?|concentrate))$/i;
const menuDetail = /^(?:(?:deli(?:[- ]style)?|select grind|pre[- ]?packaged|flower|concentrates?|(?:cured |live |hash )?(?:rosin|resin)|distillate|vapes?|vape cartridges?|disposable(?: vape)?|pre[- ]?rolls?)|(?:indica|sativa|hybrid)(?:\s+(?:dominant|vibey energy))?|(?:\d+\s*\/\s*\d+|\d*\.?\d+)\s*g(?:m|rams?)?(?:\s*\/\s*\d+\s*(?:pk|packs?|ct)(?:\s+.*)?)?|\d+\s*(?:pk|packs?|ct))$/i;
const blend = /^(?:(?:indica|sativa|hybrid)\s+blend|mixed(?:\s+strains?)?)$/i;
const brandSuffix = /^(?:cannabis(?:\s+(?:co\.?|company))?|co\.?|company|llc\.?|inc\.?)(?:\s+|$)/i;
const leadingWeight = /^(?:\d+\s*\/\s*\d+|\d*\.?\d+)\s*g(?:m|rams?)?\s+(?=(?:vape|cartridge|disposable|pre[- ]?roll|jar)\b)/i;
const weightedGrade = /^\d*\.?\d+\s*g(?:m|rams?)?\s+(?:premium|popcorn|smalls?|shake|whole buds?)$/i;
const formNoise = /\b(?:cart|cartridge|dispo(?:sable)?|vape|concentrate|select grind|pre[- ]?rolls?|(?:cured|live|hash) (?:resin|rosin)|vibey energy|tincture)\b/i;
const promotion = new RegExp(titleRules.promotion, 'i');
const potency = new RegExp(titleRules.potency, 'i');
const packaging = new RegExp(titleRules.packaging, 'i');
const stickLine = new RegExp(titleRules.stickLine, 'i');
const prerollLine = new RegExp(titleRules.prerollLine, 'i');
const prerollSuffix = new RegExp('(?:^|[\\s–—-]+)' + titleRules.prerollLine + '$', 'i');
const prerollParentheticalPack = new RegExp(titleRules.prerollParentheticalPack, 'i');
const trailheadPrerollLine = new RegExp(titleRules.trailheadPrerollLine, 'i');
const packSuffix = new RegExp(titleRules.packSuffix, 'i');
const fieldSeparator = new RegExp(titleRules.fieldSeparator, 'i');
const flowerSize = new RegExp(titleRules.flowerSize, 'i');
const flowerHeadingPrefix = /^\d*\.?\d+\s*g(?:m|rams?)?\s+flower\s+/i;
const flowerPackage = /^\d*\.?\d+\s*g(?:m|rams?)?\s+flower$/i;
const potencyAndType = /\s*\(\s*\d+(?:\.\d+)?\s*%\s*\)(?:\s+(?:hybrid|sativa|indica))?$|\s*\(\s*\d+\.\d+\s*\)\s+(?:hybrid|sativa|indica)$/i;
const totalPack = /(?:^|[\s–—-]+)\d*\.?\d+\s*g(?:m|rams?)?\s+total\s*\(\s*\d+\s*-?\s*(?:packs?|pk|ct|count)\s*\)$/i;
const prerollPackPrefix = /^\d+\s*[x×]\s*\d*\.?\d+\s*g(?:m|rams?)?\s+pre[- ]?rolls?\b\s*(?:tin\b\s*)?(?:[–—-]\s*)?/i;
const prerollFormSuffix = /(?:^|\s+)pre[- ]?rolls?(?:\s+\d+\s*-?\s*(?:packs?|pk|ct|count))?$/i;
const packOnly = value => packSuffix.test(value) && !value.replace(packSuffix, '').trim();
const prerollPackage = value => packOnly(value) || (totalPack.test(value) && !value.replace(totalPack, '').trim());
const vapePackage = /^(?:(?:\d*\.?\d+\s*g(?:m|rams?)?)\s+)?(?:(?:cured|live|hash)\s+)?(?:(?:rosin|resin|distillate)\s+)?(?:vape\s+)?(?:cartridges?|carts?|disposables?)(?:\s+only)?$/i;
const vapeHeadingPrefix = /^(?:(?:dispo(?:sable)?(?:\s+vape)?|vape\s+pen|cartridge|cart)\s*[-–—:]\s*)/i;
const vapeHeadingSuffix = /\s*(?:[-–—]\s*)?(?:(?:indica|sativa|hybrid)\s+)?(?:dispo(?:sable)?(?:\s+vape)?|vape\s+pen|cartridge|cart)(?:\s+\d*\.?\d+\s*g)?$/i;
const allInOneTitle = /\b(?:all[- ]in[- ]one|aio)\s+vape\s*[-–—:]\s*\d*\.?\d+\s*g(?:rams?)?\s+(?:mixed\s+)?(.+)$/i;
const blendSuffix = /\/\s*mixed\s+strains?$/i;
const badderDetail = /^(?:\d*\.?\d+\s*g(?:m|rams?)?\s+)?(?:(?:live|cured)\s+)?(?:badder|budder)$/i;
const unsafeHeading = value => catalogModel.isDeliBrandLabel(value) || potency.test(value) && !/[a-z]/i.test(value.replace(/(?:total|THC|CBD)/ig, ''))
  || menuDetail.test(value) || badderDetail.test(value) || vapePackage.test(value) || packaging.test(value) || weightedGrade.test(value);

// Menu labels that are absent from the brand directory, or name a product line.
const menuBrandNames = {
  'MNL': 'MN Loon',
  'Dope Cannabis': "D'Ope",
  'Epitome': 'Epitome Labs',
  'Epitome Labs': 'Epitome Labs',
  'Float Cannabis Epitome Labs': 'Epitome Labs',
  'Green Box': 'Green Box',
  'Good Green': 'Good Greens',
  'Good Greens': 'Good Greens',
  'Leaf Line': 'Leaf Line',
  'Minny Grow': 'Minny Grown',
  'Minnygrown': 'Minny Grown',
  'Moonlight': 'Moonlight',
  'MoonWake Junction': 'Verist Fields',
  'North Park Cannabis': 'Northpark Cannabis',
  'OMA': 'Laketown Farms',
};

function brandIndex(directory) {
  directory = directory.filter(brand => !catalogModel.isDeliBrandLabel(brand.name));
  const canonical = new Map(directory.map(brand => [normalize(brand.name), brand.name]));
  const names = new Map();
  for (const brand of directory) {
    for (const name of brand.aliases || []) {
      const key = normalize(name);
      if (!key || catalogModel.isDeliBrandLabel(name)) continue;
      if (names.has(key) && names.get(key) !== brand.name) names.set(key, null);
      else names.set(key, brand.name);
    }
  }
  for (const [key, name] of canonical) names.set(key, name);
  for (const [alias, brand] of Object.entries(menuBrandNames)) {
    if (!names.has(normalize(alias))) names.set(normalize(alias), brand);
  }
  const starts = new Map();
  const ends = new Map();
  for (const [key, brand] of names) {
    if (!brand) continue;
    const words = key.split(' ');
    for (const [index, word] of [[starts, words[0]], [ends, words.at(-1)]]) {
      index.set(word, Math.max(index.get(word) || 0, words.length));
    }
  }
  return {names, starts, ends};
}

function edgeBrand(text, index, side) {
  const edge = side === 'start' ? text.match(/^\S+/)?.[0] : text.match(/\S+$/)?.[0];
  if (!edge) return null;
  const normalizedEdge = normalize(edge).split(' ');
  const count = side === 'start' ? index.starts.get(normalizedEdge[0])
    : index.ends.get(normalizedEdge.at(-1));
  if (!count) return null;
  const words = [...text.matchAll(/\S+/g)];
  for (let size = Math.min(words.length, count); size > 0; size--) {
    const boundary = side === 'start' ? words[size - 1].index + words[size - 1][0].length
      : words[words.length - size].index;
    const key = normalize(side === 'start' ? text.slice(0, boundary) : text.slice(boundary));
    const brand = index.names.get(key);
    if (brand) {
      const remaining = side === 'start' ? text.slice(boundary) : text.slice(0, boundary);
      return {brand, remaining: remaining.replace(/^[\s:–—-]+|[\s:–—-]+$/g, '')};
    }
  }
  return null;
}

function dropObservedPrefix(text, label) {
  const words = text.match(/\S+/g) || [];
  const key = normalize(label);
  if (!key) return text;
  for (let length = 1; length < words.length; length++) {
    if (normalize(words.slice(0, length).join(' ')) === key) {
      return words.slice(length).join(' ').replace(/^[\s:–-]+/, '');
    }
  }
  return text;
}

export function prerollPackageHeading(value, brand) {
  let heading = String(value ?? '').trim().replace(prerollParentheticalPack, '').trim();
  if (catalogModel.canonicalBrand(brand) === 'Trailhead Cannabis') {
    heading = heading.replace(trailheadPrerollLine, '').trim();
  }
  return heading;
}

function readTitle(offer, index, findStrain) {
  const {names} = index;
  const raw = String(offer.product_name || offer.raw_scanned_product_name || offer.strain || '').trim();
  const title = raw.replace(promotion, '');
  if (!title) return null;
  const form = String(offer.category || '').toLowerCase();
  const isPreroll = catalogModel.typeOf(offer) === 'Preroll';
  const weight = Number(offer.package_g);
  const parts = title.split(fieldSeparator).map(part => part.trim()).filter(Boolean);
  let brand = names.get(normalize(offer.brand)) || '';
  let changed = raw !== title;
  const fields = parts.map(rawPart => {
    const part = isPreroll ? rawPart.replace(stickLine, '') : rawPart;
    if (part !== rawPart) changed = true;
    return {part, start: edgeBrand(part, index, 'start'), end: edgeBrand(part, index, 'end')};
  });
  const first = fields[0]?.start;
  const separatedFlowerBrand = form === 'flower' && fields.length === 3 && flowerPackage.test(fields[1].part)
    && first && !first.remaining.replace(brandSuffix, '');
  // Retailer titles can put the manufacturer before the Epitome Labs brand.
  if (first?.brand === 'Epitome Labs' && brand === 'Float Cannabis') brand = first.brand;
  const repeatedBrand = Boolean(first && fields[0].end?.brand === first.brand);
  const productLabel = first && names.get(normalize(first.remaining));
  const observedBrand = names.get(normalize(offer.observed_brand));
  if (productLabel && productLabel !== first.brand && fields.length > 1
      && fields.slice(1).every(({part}) => unsafeHeading(part))
      && (observedBrand === first.brand || (!observedBrand && brand === productLabel))) {
    return {strain: 'Strain not specified', brand: first.brand};
  }
  brand ||= fields.map(field => field.start || field.end).find(Boolean)?.brand || '';
  const pairedBrand = fields.map(field => field.end)
    .find(match => match?.brand !== brand && match?.remaining && names.get(normalize(match.remaining)) === brand);
  if (pairedBrand) brand = pairedBrand.brand;
  const candidates = [];
  let hasBlend = false;
  for (const {part, start, end} of fields) {
    let field = part;
    if (start && start.brand === brand) {
      field = start.remaining.replace(brandSuffix, '');
      const repeated = edgeBrand(field, index, 'start');
      if (repeated?.brand === brand) field = repeated.remaining;
      if (form === 'flower' && brand === 'Verist Fields') {
        field = field.replace(/\s*[-–—]\s*verist(?:\s+fields)?\s*\(flower\)$/i, '');
      }
      changed = true;
    }
    if (names.get(normalize(field))) {
      changed = true;
      continue;
    }
    if (blend.test(field) || (form === 'vape' && blendSuffix.test(field))) {
      hasBlend = true;
      changed = true;
      continue;
    }
    if (!field || unsafeHeading(field) || (isPreroll && prerollPackage(field)) || /^\d+\s*mg$/i.test(field)) {
      changed = true;
      continue;
    }
    const old = field;
    if (!start && end && findStrain(dropObservedPrefix(end.remaining, offer.brand))) {
      field = dropObservedPrefix(field, offer.brand);
    }
    if (isPreroll) {
      field = field.replace(prerollFormSuffix, '').trim();
      field = prerollPackageHeading(field, brand || offer.brand);
      if (field !== old && (!field || prerollPackage(field))) {
        changed = true;
        continue;
      }
    }
    field = field.replace(potencyAndType, '').replace(potency, '').replace(packSuffix, '').trim();
    if (form === 'flower') field = field.replace(flowerHeadingPrefix, '').replace(flowerSize, '');
    if (isPreroll) field = field.replace(totalPack, '').replace(prerollPackPrefix, '').replace(stickLine, '');
    if (form === 'vape') field = field.replace(vapeHeadingPrefix, '').replace(vapeHeadingSuffix, '');
    field = field.replace(leadingWeight, '').replace(leadingForm, '').replace(trailingForm, '').trim();
    if (form === 'flower' && weight > 0) {
      const size = field.match(/\s+(\d+\.\d+)$/);
      if (size && Number(size[1]) === weight) field = field.slice(0, size.index);
    }
    const suffix = field === part ? end : edgeBrand(field, index, 'end');
    if (suffix?.remaining && (suffix.brand === brand || (start && findStrain(suffix.remaining)))) {
      field = suffix.remaining;
      if (suffix.brand !== brand) brand = suffix.brand;
    }
    if (isPreroll) field = field.replace(prerollSuffix, '').trim();
    if (field !== old) changed = true;
    if (field && !unsafeHeading(field) && /[a-z]/i.test(field)) candidates.push(field);
  }
  if (candidates.length === 1) {
    const strain = catalogModel.canonicalListingHeading(candidates[0], isPreroll ? 'Preroll' : undefined);
    changed ||= strain !== candidates[0];
    const known = changed ? null : findStrain(strain);
    if (changed || (known && normalize(known.canonical_name) !== normalize(strain))) {
      return {strain, brand, repeatedBrand, separatedFlowerBrand};
    }
  }
  if (!changed) return null;
  if (!candidates.length && hasBlend) return {strain: 'Mixed Strains', brand};
  if (!candidates.length && (brand || (isPreroll && fields.every(({part}) => prerollPackage(part))))) return {strain: 'Strain not specified', brand};
  return null;
}

export function menuIdentityResolver(directory, findStrain, existingIdentity, findPublicStrain = () => null) {
  const index = brandIndex(directory);
  const canonicalStrain = value => {
    const key = normalize(value);
    return Object.hasOwn(strainAliases, key) ? strainAliases[key] : value;
  };
  const resolveStrain = value => findStrain(canonicalStrain(value));
  return offer => {
    if (offer.reviewed_identity || offer.product_family_decision === 'owner_confirmed_exact_listing') return null;
    const category = normalize(offer.category);
    const isPreroll = catalogModel.typeOf(offer) === 'Preroll';
    const titleMetadata = (value = '') => (isPreroll && prerollPackageHeading(value, offer.brand) !== String(value ?? '').trim())
      || potencyAndType.test(isPreroll ? value.replace(prerollFormSuffix, '') : value)
      || (isPreroll && (totalPack.test(value) || prerollPackPrefix.test(value) || packOnly(value)))
      || catalogModel.canonicalListingHeading(value, isPreroll ? 'Preroll' : undefined) !== String(value ?? '').trim();
    if (offer.brand && offer.product_name === offer.strain && offer.strain === offer.master_strain
      && !titleMetadata(offer.product_name)) return null;
    const sourceTitle = offer.product_name || offer.raw_scanned_product_name || offer.strain || '';
    const hardware = /^vapes?$/.test(category) && sourceTitle.match(allInOneTitle);
    if (hardware) {
      const name = canonicalStrain(catalogModel.canonicalListingHeading(hardware[1]));
      const known = resolveStrain(name) || findPublicStrain(name);
      if (known) return {strain: known.canonical_name, brand: index.names.get(normalize(offer.brand))};
    }
    let parsed = readTitle(offer, index, resolveStrain);
    if (parsed?.strain === 'Strain not specified' && isPreroll && prerollPackage(offer.product_name || offer.strain)) {
      const master = resolveStrain(offer.master_strain) || findPublicStrain(offer.master_strain);
      if (master && !titleMetadata(master.canonical_name)) return null;
      if (offer.raw_scanned_product_name && offer.raw_scanned_product_name !== offer.product_name) {
        parsed = readTitle({...offer, product_name: offer.raw_scanned_product_name}, index, resolveStrain) || parsed;
      }
    }
    if (!parsed) return null;
    const existing = existingIdentity(offer);
    const priorName = existing.displayStrain;
    const priorBrand = existing.displayBrand;
    const canonicalName = canonicalStrain(parsed.strain);
    const hasSourceMetadata = titleMetadata(sourceTitle);
    const parsedStrain = parsed.strain === 'Mixed Strains' ? null :
      resolveStrain(parsed.strain) || (hasSourceMetadata ? findPublicStrain(canonicalName) : null);
    const strain = parsedStrain?.canonical_name || canonicalName;
    const master = findStrain(offer.master_strain);
    const priorKey = normalize(priorName);
    // The existing display parser can remove the type while leaving its potency value.
    const hasTitleMetadata = titleMetadata(priorName) || (potencyAndType.test(sourceTitle)
      && normalize(sourceTitle.replace(/\s+(?:hybrid|sativa|indica)$/i, '')) === priorKey);
    const hasFlowerSize = category === 'flower' && (flowerSize.test(priorName) || flowerHeadingPrefix.test(priorName));
    const hasPrerollLabel = isPreroll && (prerollLine.test(priorName)
      || (/^by\s+/i.test(priorName) && edgeBrand(priorName.replace(/^by\s+/i, ''), index, 'start')?.brand === parsed.brand));
    const hasCompanySuffix = parsed.separatedFlowerBrand && priorName && !priorName.replace(brandSuffix, '');
    const hasResidue = priorName === 'Strain not specified' || (parsed.brand && [edgeBrand(priorName, index, 'start'), edgeBrand(priorName, index, 'end')]
      .some(match => match?.brand === parsed.brand))
      || promotion.test(priorName) || formNoise.test(priorName) || unsafeHeading(priorName) || stickLine.test(priorName) || packSuffix.test(priorName)
      || /^(?:thc$|cannabis(?:\s+(?:co|company))?\b)/i.test(priorName)
      || hasTitleMetadata || /\s\d+\.\d+$/.test(priorName) || blend.test(priorName) || hasFlowerSize || hasPrerollLabel || hasCompanySuffix
      || (parsedStrain && parsed.brand && priorKey.endsWith(' ' + normalize(parsed.strain)));
    const hasTitleSize = category === 'flower' && flowerSize.test(offer.product_name);
    const explicitBlend = strain === 'Mixed Strains';
    const brandOnly = strain === 'Strain not specified';
    const named = Boolean(parsedStrain);
    const corrected = normalize(parsed.strain) === priorKey || normalize(strain) === priorKey || explicitBlend || brandOnly || hasFlowerSize || hasPrerollLabel || hasCompanySuffix
      || (hasResidue && (named || hasTitleMetadata || promotion.test(priorName) || hasTitleSize || parsed.repeatedBrand || unsafeHeading(priorName) || stickLine.test(priorName) || packSuffix.test(priorName)
        || /^(?:vapes?|concentrates?)$/.test(category) || offer.product_name?.includes('|')));
    if (!corrected || (master && normalize(master.canonical_name) !== normalize(strain) && !hasResidue)) return null;
    if (strain === priorName && normalize(strain) === normalize(offer.strain)
      && (!parsed.brand || (parsed.brand === priorBrand && normalize(parsed.brand) === normalize(offer.brand)))) return null;
    return {strain, brand: parsed.brand};
  };
}
