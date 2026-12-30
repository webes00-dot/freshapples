import catalogModel from '../catalog-model.js';
import { hasDeliBrandLabel, isUnknownBrand, normalizeDeliBrand, unconfirmedBrand } from './deli-brand.js';
import { publicationRules, publicationQueries } from './catalog-publication.js';
import { monthlyMarketPrices } from './market-prices.js';
import { latestScanQuery } from './scan-status.js';
import { catalogLinkKey } from './scanner-retired-links.js';
import reviewedMenuIdentities from '../collector/config/reviewed_menu_identities.json' with { type: 'json' };
import { flowerShopHeading, flowerShopRetailer, menuIdentityResolver } from './menu-title.js';
import menuStrainAliases from './menu-strain-aliases.json' with { type: 'json' };
import { retailerClosure, withRetailerClosure } from './retailer-closures.js';
import { isExcludedOffer } from './offer-exclusions.js';
import { isEdibleOffer, observedCategory, offerQuality } from './offer-quality.js';
import legacyRetailerLinks from '../config/legacy-retailer-links.json' with { type: 'json' };
import reviewedOfferBrands from '../config/reviewed-offer-brands.json' with { type: 'json' };
import cultivarSourceRules from '../config/cultivar-source-rules.json' with { type: 'json' };
import reviewedCategoryOffers from '../config/reviewed-category-offers.json' with { type: 'json' };

const normalize = value => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = value => Array.isArray(value) ? value :
  String(value ?? '').split(/[,;|\n]/).map(item => item.trim()).filter(Boolean);
const present = value => typeof value === 'string' && value.trim() !== '';
const values = row => Object.fromEntries(Object.entries(row).filter(([, value]) => present(value)));

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? value : '';
  } catch {
    return '';
  }
}

function cultivarReference(value) {
  const source = httpUrl(value);
  if (!source) return '';
  const url = new URL(source);
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const marketPaths = Object.hasOwn(cultivarSourceRules.marketPaths, host) ? cultivarSourceRules.marketPaths[host] : [];
  if (cultivarSourceRules.marketHosts.includes(host)
      || cultivarSourceRules.marketHostSuffixes.some(suffix => host.endsWith(suffix))
      || marketPaths.some(path => url.pathname.toLowerCase().startsWith(path))) {
    return '';
  }
  return source;
}

function reviewedListingFields(offer) {
  return {
    ...values({
      raw_scanned_product_name: offer.raw_scanned_product_name,
      product_form: offer.product_form,
      extract_type: offer.extract_type,
      product_variant: offer.product_variant,
      strain_type: offer.strain_type,
      ...(reviewed(offer) && {
        strain: offer.strain, master_strain: offer.master_strain, menu_strain: offer.menu_strain,
        brand: offer.brand, brand_family: offer.brand_family, menu_brand: offer.menu_brand,
        product_family: offer.product_family, product_family_decision: offer.product_family_decision,
        parent_company: offer.parent_company,
      }),
    }),
    ...(hasReviewedIdentity(offer) && {reviewed_identity: true}),
    ...(Number.isSafeInteger(offer.pack_count) && offer.pack_count > 0 && {pack_count: offer.pack_count}),
  };
}

function scannerObservation(row, offer) {
  return {
    price: row.price_cents / 100,
    analytics_price: row.price_cents / 100,
    checked_at: row.observed_at,
    observation_source_url: row.source_url,
    source_method: offer.source_method ?? undefined,
    source_reference: undefined,
    price_selection: offer.price_selection ?? undefined,
    stock_status: 'not_verified',
    record_status: 'source_observed',
    superseded_observation: undefined,
  };
}

function directoryIndex(rows, nameField) {
  const exact = new Map(rows.map(row => [normalize(row[nameField]), row]));
  const alternate = new Map();
  for (const row of rows) {
    for (const name of aliases(row.aliases)) {
      const key = normalize(name);
      if (alternate.has(key) && alternate.get(key) !== row) alternate.set(key, null);
      else alternate.set(key, row);
    }
  }
  return name => exact.get(normalize(name)) ?? alternate.get(normalize(name));
}

function strainDirectory(rows, entityAliases) {
  const strainKey = name => normalize(String(name ?? '').replace(/\s+×\s+/g, ' x '));
  const canonical = new Map(rows.map(row => [strainKey(row.canonical_name), row]));
  const alternates = new Map();
  function addAlias(name, row) {
    const key = strainKey(name);
    if (!key || key === strainKey(row.canonical_name)) return;
    alternates.set(key, alternates.has(key) && alternates.get(key) !== row ? null : row);
  }
  for (const row of rows) {
    for (const name of aliases(row.aliases)) addAlias(name, row);
  }
  for (const alias of entityAliases) {
    const row = canonical.get(strainKey(alias.canonical_name));
    if (alias.entity_type === 'strain' && row) addAlias(alias.observed_name, row);
  }

  for (const [name, canonicalName] of Object.entries(menuStrainAliases)) {
    const key = strainKey(canonicalName);
    if (!canonical.has(key)) canonical.set(key, {canonical_name: canonicalName});
    addAlias(name, canonical.get(key));
  }

  const exact = name => alternates.get(name) ?? canonical.get(name);
  const compact = new Map();
  for (const name of new Set([...canonical.keys(), ...alternates.keys()])) {
    const key = name.replaceAll(' ', '');
    const row = alternates.has(name) && !alternates.get(name) ? null : exact(name);
    compact.set(key, compact.has(key) && compact.get(key) !== row ? null : row);
  }
  return name => {
    const key = strainKey(name);
    return exact(key) ?? compact.get(key.replaceAll(' ', ''));
  };
}

function urlIdentity(value) {
  if (!httpUrl(value)) return '';
  const url = new URL(value);
  const path = url.host.toLowerCase() + url.pathname.replace(/\/$/, '');
  const leaflyProduct = path.match(/^(?:www\.)?leafly\.com(\/dispensary-info\/[^/]+\/p\/\d+)(?:\/|$)/i);
  const variant = url.searchParams.get('variant');
  if (leaflyProduct && variant && /^\d+$/.test(variant)) {
    const key = 'leafly.com' + leaflyProduct[1].toLowerCase() + '?variant=' + variant;
    if (Object.hasOwn(reviewedMenuIdentities, key)) return key;
  }
  return path;
}

const reviewedLeaflyProduct = url => url.startsWith('leafly.com/') && Object.hasOwn(reviewedMenuIdentities, url);

const categoryOfferIds = new Set(reviewedCategoryOffers.map(row => row.offerId));
const categorySourceProducts = new Set(reviewedCategoryOffers.map(row => row.retailerId + '|' + row.sourceProductId));
function productPage(offer, url = urlIdentity(offer.url)) {
  if (reviewedLeaflyProduct(url)) return true;
  if (!/\/(products?\/|pdp\/)/i.test(url) || categoryOfferIds.has(offer.id)) return false;
  return ![offer.source_product_id, offer.source_id].some(id => id &&
    categorySourceProducts.has(offer.retailer_id + '|' + id));
}
const hasReviewedIdentity = offer => offer.reviewed_identity === true || offer.reviewed_identity === 1;
const reviewed = offer => hasReviewedIdentity(offer) || offer.product_family_decision === 'owner_confirmed_exact_listing';

function reviewedFlowhubKey(url) {
  const match = url.match(/^([^/]+)\/(?:rec|med)\/[^/]+\/pdp\/[^/]+\/v\/([^/]+)$/i);
  if (!match) return '';
  const key = `${match[1]}/${match[2]}`;
  return Object.hasOwn(reviewedMenuIdentities, key) ? key : '';
}

function reviewedMenuIdentity(url) {
  const identity = urlIdentity(url);
  const key = reviewedLeaflyProduct(identity) ? identity : reviewedFlowhubKey(identity);
  return key ? reviewedMenuIdentities[key] : null;
}

function listingKey(offer) {
  const url = urlIdentity(offer.url);
  if (!offer.retailer_id || !url) return '';
  const key = [offer.retailer_id, url, Number(offer.package_g) || 0];
  if (productPage(offer, url)) {
    key[1] = reviewedFlowhubKey(url) || url;
    key.push(catalogModel.typeOf(offer));
  } else if (offer.source_method === "dutchie_menu" && offer.source_id) {
    key.push(offer.source_id);
  } else {
    key.push(normalize(offer.master_strain || offer.strain), normalize(offer.brand), normalize(offer.category));
  }
  return key.join('|');
}

export function mergeCatalog(snapshot, {retailers, brands, strains, offers, retiredLinks = [],
  redirects = [], entityAliases = [], blockedProducts, includeUnpublished = false, liveOnly = false, masterCards}) {
  // Generic product-format placeholders are never actual brand cards.
  brands = brands.filter(row => !isUnknownBrand(row.canonical_name));
  const publication = publicationRules(includeUnpublished ? {} : {
    retailers, brands, strains, redirects, entityAliases, blockedProducts,
    legacyRetailers: snapshot.retailers, legacyBrands: snapshot.brands,
  });
  const retailerHidden = row => publication.retailerHidden({
    ids: [row.id, row.source_key, row.license_id], names: [row.name, row.display_name],
    addresses: [row.address, row.map_address], urls: [row.menu_url, row.website_url],
  });
  const isHiddenOffer = (row, productKey) => publication.active && (
    publication.offerHidden(row, productKey) ||
    publication.strainHidden(catalogModel.enriched(row).displayStrain)
  );
  const retired = new Set(retiredLinks.map(row => row.url_key));
  const retailerRows = new Map();
  for (const row of retailers) {
    for (const key of [row.source_key, row.license_id].filter(Boolean)) retailerRows.set(key, row);
  }
  const retailersById = new Map(retailers.map(row => [row.id, row]));
  const flowerShop = retailerRows.get(flowerShopRetailer);
  if (flowerShop) retailerRows.set('RESEARCH-PRICED-128', flowerShop);
  for (const redirect of redirects) {
    const row = retailersById.get(redirect.retailer_id);
    if (row) retailerRows.set(redirect.source_key, row);
  }
  const legacyRetailerSources = new Map();
  for (const {retailerId, legacyId, legacyName, source} of legacyRetailerLinks) {
    const row = retailerRows.get(retailerId);
    if (!row) continue;
    if (legacyId && !retailerRows.has(legacyId)) retailerRows.set(legacyId, row);
    if (legacyName && source) legacyRetailerSources.set(normalize(legacyName) + '|' + urlIdentity(source), row);
  }
  function attachRetailer(offer) {
    const row = retailerRows.get(offer.retailer_id)
      || legacyRetailerSources.get(normalize(offer.retailer) + '|' + urlIdentity(offer.url));
    return row ? {...offer, retailer_id: row.license_id || row.source_key} : offer;
  }
  const retailerAddresses = new Map();
  for (const row of retailers) {
    const key = normalize(row.address);
    if (key) retailerAddresses.set(key, retailerAddresses.has(key) ? null : row);
  }
  const findRetailer = (id, address) => retailerRows.get(id) || retailerAddresses.get(normalize(address));
  const retailerEntries = new Map(snapshot.retailers.map(row => [row.license_id || row.id, row]));
  const catalogRetailers = new Map();
  for (const [key, current] of retailerEntries) {
    const row = retailerRows.get(key) || (masterCards && findRetailer(key, current.address));
    catalogRetailers.set(key, row ? {
      ...current,
      ...values({
        name: row.display_name, address: row.address, menu_url: httpUrl(row.menu_url),
        website_url: httpUrl(row.website_url), ownership_group: row.ownership_group,
      }),
      retailer_aliases: [...new Set([
        ...aliases(current.retailer_aliases), ...aliases(row.aliases),
        ...(row.display_name && current.name !== row.display_name ? [current.name] : []),
      ])],
    } : current);
  }
  for (const row of retailers) {
    const key = row.license_id || row.source_key;
    if (!catalogRetailers.has(key) && row.display_name) {
      catalogRetailers.set(key, {
        id: key, license_id: key, name: row.display_name, address: row.address || '',
        website_url: httpUrl(row.website_url), menu_url: httpUrl(row.menu_url),
        retailer_aliases: aliases(row.aliases), ownership_group: row.ownership_group || '',
      });
    }
  }

  const legacyBrands = snapshot.brands.filter(row => !isUnknownBrand(row.name));
  const catalogBrands = new Map(legacyBrands.map(brand => [normalize(brand.name), brand]));
  const legacyBrandName = directoryIndex(legacyBrands, 'name');
  const brandTags = new Map((snapshot.business_tags?.brands || []).map(tag => [normalize(tag.name), tag]));
  const findLiveBrandName = directoryIndex(brands.filter(row =>
    row.research_status !== 'scanner_hold' || row.do_not_publish === 1), 'canonical_name');
  const brandRedirects = new Map(entityAliases.filter(row => row.entity_type === 'brand')
    .map(row => [normalize(row.observed_name), row.canonical_name]));
  const findLiveBrand = name => findLiveBrandName(brandRedirects.get(normalize(name))) || findLiveBrandName(name);
  const legacyByBrand = new Map();
  const legacyAliases = new Map();
  for (const [key, legacy] of catalogBrands) {
    const legacyNames = [legacy.name, ...aliases(legacy.aliases)];
    const matches = new Set(legacyNames.map(findLiveBrand).filter(Boolean));
    const row = findLiveBrand(legacy.name) || (matches.size === 1 ? matches.values().next().value : null);
    if (!row) continue;
    const entries = legacyByBrand.get(row) || [];
    entries.push(legacy);
    legacyByBrand.set(row, entries);
    for (const name of legacyNames) {
      const alias = normalize(name);
      if (legacyAliases.has(alias) && legacyAliases.get(alias) !== row) legacyAliases.set(alias, null);
      else legacyAliases.set(alias, row);
    }
    if (key !== normalize(row.canonical_name)) catalogBrands.delete(key);
  }
  const findBrand = name => isUnknownBrand(name) ? undefined : findLiveBrand(name) || legacyAliases.get(normalize(name));
  const inheritedTags = new Map();
  for (const [key, tag] of brandTags) {
    const row = findBrand(tag.name);
    if (!row || key === normalize(row.canonical_name)) continue;
    if (!inheritedTags.has(row)) inheritedTags.set(row, tag);
    brandTags.delete(key);
  }
  for (const row of brands) {
    if (row.research_status === 'scanner_hold') continue;
    const key = normalize(row.canonical_name);
    const legacy = legacyByBrand.get(row) || [];
    const existing = catalogBrands.get(key) || legacy[0];
    catalogBrands.set(key, {
      ...existing,
      ...values({
        name: row.canonical_name, url: httpUrl(row.website_url), summary: row.summary,
        logo_url: httpUrl(row.logo_url), about_url: httpUrl(row.about_url),
        cultivation_type: row.cultivation_type, research_status: row.research_status,
        ownership_group: row.ownership_group,
      }),
      aliases: [...new Set([...aliases(row.aliases), ...legacy.flatMap(entry => [entry.name, ...aliases(entry.aliases)])])]
        .filter(name => normalize(name) !== key && findBrand(name) === row),
    });
    const tag = {...(brandTags.get(key) || inheritedTags.get(row)), name: row.canonical_name, canonical_name: row.canonical_name};
    const verified = new Set(tag.verified_tags || []);
    for (const [field, label, status] of [
      ['tribal', 'Tribal', row.tribal_status],
      ['sea', 'SEA', row.sea_status],
      ['corporate', 'Corporate', row.corporate_tag],
      ['white_label', 'White Label', row.white_label_status],
    ]) {
      if (status !== 'Yes' && status !== 'No') continue;
      tag[field] = status;
      if (status === 'Yes') verified.add(label);
      else verified.delete(label);
    }
    brandTags.set(key, {...tag, verified_tags: [...verified]});
  }

  const matchableStrains = strains.filter(row => row.review_status !== 'scanner_hold' || row.do_not_publish === 1);
  const masterStrainRows = new Set(matchableStrains);
  const findStrain = strainDirectory(matchableStrains, entityAliases);
  const strainKeys = new Map();
  const publicStrains = Object.keys(snapshot.strain_profile_references || {}).map(canonical_name => ({canonical_name}));
  const publicStrainsByName = directoryIndex([
    ...publicStrains,
    ...(snapshot.strain_genetics || []).filter(entry => entry.strain)
      .map(entry => ({canonical_name: entry.strain})),
  ], 'canonical_name');
  for (const row of [...matchableStrains, ...publicStrains]) {
    const canonical = findStrain(row.canonical_name) || row;
    const key = normalize(canonical.canonical_name).replaceAll(' ', '');
    if (!strainKeys.has(key)) strainKeys.set(key, canonical);
    else if (strainKeys.get(key)?.canonical_name !== canonical.canonical_name) strainKeys.set(key, null);
  }
  const findMenuStrain = name => {
    const exact = findStrain(name);
    if (exact) return exact;
    const key = normalize(name);
    const candidate = strainKeys.get(key.replaceAll(' ', ''));
    if (candidate && normalize(candidate.canonical_name) !== key) return candidate;
  };
  const readMenuIdentity = menuIdentityResolver([...catalogBrands.values()], findMenuStrain, catalogModel.enriched, publicStrainsByName);
  const genetics = new Map();
  for (const entry of snapshot.strain_genetics || []) {
    const key = normalize(entry.strain);
    if (!genetics.has(key)) genetics.set(key, []);
    if (entry.source_url && !cultivarReference(entry.source_url)) {
      const {source_url, source, ...profile} = entry;
      genetics.get(key).push(profile);
    } else {
      genetics.get(key).push(entry);
    }
  }
  const strainTypes = {...snapshot.strain_types};
  const references = {...snapshot.strain_profile_references};
  for (const [name, reference] of Object.entries(references)) {
    if (reference?.url && !cultivarReference(reference.url)) delete references[name];
  }
  for (const row of strains) {
    if (row.review_status === 'scanner_hold') continue;
    const key = normalize(row.canonical_name);
    const entries = genetics.get(key) || [];
    const source = cultivarReference(row.reference_url);
    const classification = row.classification || row.indica_sativa;
    if (classification) {
      for (const name of [row.canonical_name, ...aliases(row.aliases)]) strainTypes[name.toLowerCase()] = classification;
    }
    if (source) references[row.canonical_name] = {url: source, source: row.reference_name || new URL(source).hostname};
    const publicFields = values({
      classification, indica_sativa: classification, parent1: row.parent1, parent2: row.parent2,
      breeder: row.breeder, terpenes: row.terpenes, flowering_time: row.flowering_time,
      children: row.known_children, note: row.notes,
      ...(source && {source_url: source, source: row.reference_name || new URL(source).hostname}),
    });
    if (Object.keys(publicFields).length) {
      const profile = {strain: row.canonical_name, ...publicFields};
      const sameSource = source ? entries.findIndex(entry => entry.source_url === source) : -1;
      if (sameSource !== -1) {
        genetics.set(key, entries.map((entry, index) => index === sameSource ? {...entry, ...profile} : entry));
      } else {
        genetics.set(key, [...entries, profile]);
      }
    }
  }

  function reviewedRetailerFields(url) {
    const identity = reviewedMenuIdentity(url);
    const retailer = catalogRetailers.get(identity?.retailer_id);
    return retailer ? {
      retailer_id: identity.retailer_id, retailer: retailer.name, address: retailer.address, city: identity.city,
    } : {};
  }

  function enrich(offer) {
    const deli = hasDeliBrandLabel(offer);
    if (deli) offer = normalizeDeliBrand(offer);
    const retailer = catalogRetailers.get(offer.retailer_id);
    const munchiezHalleBerry = /^munch(?:iez)? cannabis(?: co| mn)?$/.test(normalize(offer.retailer))
      && normalize(offer.strain) === 'halle berry' && catalogModel.typeOf(offer) === 'Preroll';
    const reviewedIdentity = reviewedMenuIdentity(offer.url) || catalogModel.auroraResinIdentity(offer)
      || (munchiezHalleBerry ? {strain: 'Halle Berry', brand: 'Redwood County Weed Management'} : null);
    const reviewedPack = catalogModel.northparkPrerollPack(offer);
    const brand = findBrand(reviewedIdentity?.brand || offer.brand_family) || findBrand(offer.brand);
    const keepReviewedFields = reviewed(offer) && !reviewedIdentity;
    const correctedWeight = reviewedPack?.nominal_g ?? (catalogModel.halfGramFivePack(offer) ? 2.5
      : reviewedIdentity || keepReviewedFields ? null : catalogModel.renderedDecimalWeight(offer));
    const form = catalogModel.typeOf(offer);
    const isFlowerShop = offer.retailer_id === flowerShopRetailer
      || offer.retailer_id === 'RESEARCH-PRICED-128';
    const menuTitle = isFlowerShop ? flowerShopHeading(offer.product_name, form === 'Preroll') : offer.product_name;
    const menuIdentity = reviewedIdentity || readMenuIdentity({...offer, product_name: menuTitle, ...(deli && isUnknownBrand(offer.brand) ? {brand:'', reviewed_identity:false, product_family_decision:undefined} : {})});
    const brandCorrection = Object.hasOwn(reviewedOfferBrands, offer.id) ? reviewedOfferBrands[offer.id] : null;
    const confirmedBrand = !keepReviewedFields && !reviewedIdentity && brandCorrection && brandCorrection.productName === offer.product_name
      ? findBrand(brandCorrection.brand)?.canonical_name || brandCorrection.brand : '';
    const displayBrand = deli
      ? [reviewedIdentity?.brand, confirmedBrand, menuIdentity?.brand, brand?.canonical_name, offer.brand].find(name => !isUnknownBrand(name)) || unconfirmedBrand
      : keepReviewedFields ? offer.brand : confirmedBrand || menuIdentity?.brand || brand?.canonical_name || offer.brand;
    const isNorthpark = catalogModel.canonicalBrand(displayBrand) === 'Northpark Cannabis';
    const menuStrain = menuIdentity?.strain || offer.menu_strain;
    const declaredStrain = menuStrain || offer.master_strain;
    const originalHeading = declaredStrain || catalogModel.enriched(offer).displayStrain;
    const cleanedHeading = isFlowerShop && !reviewedIdentity ? flowerShopHeading(originalHeading, form === 'Preroll') : originalHeading;
    const heading = catalogModel.canonicalListingHeading(cleanedHeading, form);
    const strain = findStrain(heading) || (cleanedHeading === originalHeading && findStrain(declaredStrain || offer.strain));
    const canonicalizedHeading = heading !== originalHeading
      || (strain && strain.canonical_name.toLowerCase() !== heading.trim().toLowerCase());
    const resolvedAurora = !reviewedIdentity && strain &&
      catalogModel.auroraResinIdentity({...offer, master_strain: strain.canonical_name});
    const title = normalize(offer.product_name);
    const variant = /\bdeli style flower\b/.test(title) && catalogModel.typeOf(offer) === 'Flower' ? 'Deli Style'
      : /\blive rosin\b/.test(title) && catalogModel.typeOf(offer) === 'Concentrates' ? 'Live Rosin' : '';
    return {
      ...offer,
      ...(catalogModel.hasUnverifiedProductForm(offer)
        ? {category: 'Unverified', source_category: offer.source_category || offer.category} : {}),
      ...(correctedWeight !== null ? {package_g: correctedWeight} : {}),
      ...(reviewedPack ? {pack_count: reviewedPack.count, pack_unit_g: reviewedPack.unit_g} : {}),
      ...(reviewedIdentity ? {reviewed_identity: true} : {}),
      ...values({
        retailer: retailer?.name, address: retailer?.address,
        master_strain: strain?.canonical_name,
        strain_type: reviewedIdentity?.strain_type || (keepReviewedFields && offer.strain_type) || strain?.classification || strain?.indica_sativa,
        brand: isNorthpark ? 'Northpark Cannabis' : displayBrand,
        brand_family: isNorthpark ? 'Northpark Cannabis' : keepReviewedFields ? offer.brand_family : reviewedIdentity && brand ? brand.canonical_name : confirmedBrand || menuIdentity?.brand || brand?.canonical_name,
        parent_company: reviewedIdentity?.parent_company,
        extract_type: reviewedIdentity?.extract_type || resolvedAurora?.extract_type,
        menu_strain: resolvedAurora?.strain || (menuStrain || canonicalizedHeading ? strain?.canonical_name || menuStrain || heading : undefined),
        product_variant: offer.product_variant || variant,
        menu_brand: isNorthpark ? 'Northpark Cannabis' : (keepReviewedFields && offer.menu_brand) || confirmedBrand || menuIdentity?.brand || (!keepReviewedFields && brand && normalize(offer.brand) !== normalize(brand.canonical_name)
          ? brand.canonical_name : ''),
      }),
      ...(deli && {brand: displayBrand, brand_family: displayBrand, menu_brand: displayBrand}),
    };
  }

  const catalog = [];
  const productKeys = new Map();
  const withheldPages = new Set();
  function withheld(raw, enriched, productKey) {
    if (!isHiddenOffer(raw, productKey) && !isHiddenOffer(enriched, productKey)) return false;
    if (productPage(enriched)) {
      const key = listingKey(enriched);
      if (key) withheldPages.add(key);
    }
    return true;
  }
  function validated(offer, rawSource) {
    const {grams, reasons} = offerQuality({...offer, raw_source: rawSource});
    return reasons.length ? null : grams === null ? offer : {...offer, package_g: grams};
  }
  for (const archived of snapshot.catalog) {
    const entry = attachRetailer({...archived, ...reviewedRetailerFields(archived.url)});
    if (isExcludedOffer(archived) || isExcludedOffer(entry) || retired.has(catalogLinkKey(entry.url))
      || retailerClosure(archived) || retailerClosure(entry) || catalogModel.isTincture(entry) || isEdibleOffer(entry)) continue;
    const enriched = enrich(entry);
    const offer = validated(enriched, entry.raw_source);
    if (withheld(entry, offer || enriched) || !offer || liveOnly) continue;
    const key = listingKey(offer);
    const index = key && productKeys.get(key);
    if (Number.isInteger(index) && productPage(offer)) {
      const prior = catalog[index];
      if (reviewed(offer) && !reviewed(prior)) catalog[index] = offer;
      continue;
    }
    if (key) productKeys.set(key, productKeys.has(key) ? null : catalog.length);
    catalog.push(offer);
  }
  for (const row of offers) {
    const offer = JSON.parse(row.public_json);
    const location = reviewedRetailerFields(row.source_url);
    const source = {
      ...offer, ...location, url: row.source_url,
      store_id: location.retailer_id || offer.store_id,
      retailer_key: location.retailer_id || row.retailer_key,
    };
    if (isExcludedOffer(source) || isEdibleOffer(source) || retired.has(catalogLinkKey(row.source_url)) ||
        retailerClosure(source) || catalogModel.isTincture(offer)) continue;
    const enriched = enrich({
      id: offer.id, retailer_id: offer.store_id, retailer: offer.retailer,
      strain: offer.strain || offer.product_name, brand: offer.brand || '',
      product_name: offer.product_name, category: observedCategory(offer), package_g: offer.package_g,
      observed_brand: offer.observed_brand, source_brand_label: offer.source_brand_label,
      ...(hasDeliBrandLabel(offer) && {brand_family:offer.brand_family, menu_brand:offer.menu_brand}),
      url: row.source_url, source_id: offer.source_id, availability_status: 'listed',
      ...reviewedListingFields(offer),
      ...scannerObservation(row, offer),
      ...location,
    });
    const product = validated(enriched, offer.raw_source);
    if (withheld(source, product || enriched, row.offer_key) || !product) continue;
    const key = listingKey(product);
    const index = productKeys.get(key);
    if (Number.isInteger(index)) {
      const current = catalog[index];
      const currentTime = Date.parse(current.checked_at);
      const observedTime = Date.parse(product.checked_at);
      const useObservation = Number.isFinite(observedTime)
        && (!Number.isFinite(currentTime) || observedTime > currentTime);
      const useReviewedIdentity = reviewed(product) && !reviewed(current);
      if (useObservation || useReviewedIdentity) {
        catalog[index] = {
          ...current,
          ...(useReviewedIdentity && reviewedListingFields(product)),
          ...(useObservation && scannerObservation(row, offer)),
        };
      }
    } else {
      if (key && !productKeys.has(key)) productKeys.set(key, catalog.length);
      catalog.push(product);
    }
  }
  // The historical and scanner records can disagree about the brand of the
  // same product page. A rejected copy must not expose its alternate record.
  const eligibleCatalog = withheldPages.size ? catalog.filter(row =>
    !productPage(row) || !withheldPages.has(listingKey(row))) : catalog;
  const publicCatalog = !masterCards ? eligibleCatalog : eligibleCatalog.flatMap(offer => {
    const retailer = findRetailer(offer.retailer_id, offer.address);
    const [heading] = catalogModel.groupOffers([offer]);
    const display = heading?.offers[0];
    const strainName = display?.displayStrain;
    const displayBrand = hasDeliBrandLabel(offer) ? offer.brand : display?.displayBrand || catalogModel.enriched(offer).displayBrand;
    const brandName = legacyBrandName(displayBrand)?.name || displayBrand;
    const strain = findStrain(strainName);
    const brand = findBrand(brandName);
    const linkedStrain = masterStrainRows.has(strain) ? strain : null;
    const unconfirmedDeli = hasDeliBrandLabel(offer) && isUnknownBrand(brandName);
    if (!retailer || !linkedStrain || !brand) {
      masterCards.missing?.({
        offer, retailer, strain: linkedStrain, brand,
        strainName, brandName: isUnknownBrand(brandName) ? '' : brandName,
      });
      if (!retailer || !linkedStrain || !unconfirmedDeli) return [];
    }
    if (retailer.do_not_publish || linkedStrain.do_not_publish || brand?.do_not_publish) return [];
    return [{
      ...offer, retailer_id: retailer.license_id || retailer.source_key, retailer: retailer.display_name,
      master_strain: linkedStrain.canonical_name, menu_strain: linkedStrain.canonical_name,
      brand: brand?.canonical_name || unconfirmedBrand, menu_brand: brand?.canonical_name || unconfirmedBrand, brand_family: brand?.canonical_name || unconfirmedBrand,
      master_identity: true,
    }];
  });
  const seenRetailers = new Set();
  const publicRetailers = [...catalogRetailers.values()].flatMap(row => {
    if (retailerHidden(row)) return [];
    if (!masterCards) return [withRetailerClosure(row)];
    const master = findRetailer(row.license_id || row.id, row.address);
    const key = master?.license_id || master?.source_key;
    if (!key || seenRetailers.has(key) || master.do_not_publish) return [];
    seenRetailers.add(key);
    return [withRetailerClosure({...row, id: key, license_id: master.license_id})];
  });
  const filterStrains = entries => Object.fromEntries(Object.entries(entries || {})
    .filter(([name]) => !publication.strainHidden(name)));
  const publicGenetics = [...genetics.values()].flat().filter(row => !publication.strainHidden(row.strain));
  return {
    ...snapshot, catalog: publicCatalog, retailers: publicRetailers,
    brands: [...catalogBrands.values()].filter(row => !publication.brandHidden(row.name)
      && (!masterCards || findBrand(row.name)?.canonical_name === row.name)),
    business_tags: {
      ...snapshot.business_tags,
      brands: [...brandTags.values()].filter(row => !isUnknownBrand(row.name) && !publication.brandHidden(row.name)),
      ...(snapshot.business_tags?.retailers && {
        retailers: snapshot.business_tags.retailers.filter(row => !retailerHidden(row)),
      }),
    },
    strain_genetics: publicGenetics, strain_types: filterStrains(strainTypes),
    strain_profile_references: filterStrains(references),
    ...(publication.active && snapshot.rcwm_strains && {
      rcwm_strains: {...snapshot.rcwm_strains, strains: filterStrains(snapshot.rcwm_strains.strains)},
    }),
    ...(snapshot.manifest && {
      manifest: {...snapshot.manifest, listings: publicCatalog.length,
        retailers: new Set(publicCatalog.map(row => row.retailer_id || row.retailer)).size,
        retailer_directory_locations: publicRetailers.length,
        new_retailer_sources: undefined, new_offers_source_observed: undefined,
        last_auto_promotion: undefined, menu_url_audit: undefined},
    }),
  };
}

// The observation ledger keeps a completed scan readable while the next scan
// updates the same scanner offers in batches.
const offersFromScan = `
  SELECT p.product_key AS offer_key, p.retailer_key, p.observed_at, p.price_cents, p.source_url,
    CASE
      WHEN o.observed_at = p.observed_at THEN o.public_json
      WHEN json_extract(o.public_json, '$.reviewed_identity') IS 1 THEN
        json_patch(o.public_json, json_object(
          'checked_at', p.observed_at, 'price_cents', p.price_cents,
          'source_method', json_extract(p.raw_json, '$.offer.source_method'),
          'price_selection', json_extract(p.raw_json, '$.offer.price_selection'),
          'raw_source', json_extract(p.raw_json, '$.offer.raw_source')))
      ELSE json_extract(p.raw_json, '$.offer')
    END AS public_json
  FROM price_observations p
  JOIN scanner_offers o ON o.offer_key = p.product_key AND o.retailer_key = p.retailer_key
  WHERE p.observed_at = ? AND p.product_key LIKE 'scanner:%'
  ORDER BY p.product_key`;

export async function liveCatalog(request, env, {includeUnpublished = false, revision = 0, checkedAt,
  masterCards = env.MASTER_CARDS === 'enabled', missing} = {}) {
  const url = new URL(request.url);
  const historical = url.pathname === '/data/market-price-catalog.json';
  const baselineUrl = new URL('/data/site-data.json', url);
  const response = await env.ASSETS.fetch(new Request(baselineUrl));
  if (!response.ok) return response;

  const queries = [
    "SELECT source_key, license_id, display_name, address, menu_url, website_url, aliases, ownership_group, id, do_not_publish FROM retailers",
    "SELECT canonical_name, aliases, website_url, summary, about_url, cultivation_type, logo_url, research_status, ownership_group, tribal_status, sea_status, corporate_tag, white_label_status, do_not_publish FROM brands WHERE coalesce(research_status, '') <> 'scanner_hold' OR do_not_publish = 1",
    "SELECT canonical_name, aliases, classification, indica_sativa, parent1, parent2, breeder, terpenes, flowering_time, known_children, notes, reference_url, reference_name, review_status, do_not_publish FROM strains WHERE coalesce(review_status, '') <> 'scanner_hold' OR do_not_publish = 1",
    "SELECT url_key FROM scanner_retired_links",
    ...publicationQueries,
  ];
  if (masterCards && !includeUnpublished) queries.push(`
    SELECT 'strain' AS entity_type, n.old_name AS observed_name, s.canonical_name
    FROM catalog_entity_renames n JOIN strains s ON s.id = n.record_id WHERE n.entity_type = 'strain'
    UNION ALL
    SELECT 'brand', n.old_name, b.canonical_name
    FROM catalog_entity_renames n JOIN brands b ON b.id = n.record_id WHERE n.entity_type = 'brand'
  `);
  try {
    if (!historical && checkedAt === undefined) {
      checkedAt = (await env.CATALOG_DB.prepare(latestScanQuery).first())?.checked_at ?? null;
    }
    const offerQuery = historical
      ? env.CATALOG_DB.prepare('SELECT offer_key, retailer_key, observed_at, price_cents, source_url, public_json FROM scanner_offers ORDER BY observed_at DESC, offer_key')
      : env.CATALOG_DB.prepare(offersFromScan).bind(checkedAt);
    const [snapshot, [offerRows, ...results]] = await Promise.all([
      response.json(),
      env.CATALOG_DB.batch([offerQuery, ...queries.map(sql => env.CATALOG_DB.prepare(sql))]),
    ]);
    const [retailers, brands, strains, retiredLinks, redirects, entityAliases, blockedProducts, renames = []] =
      results.map(result => result.results);
    const data = mergeCatalog(snapshot, {retailers, brands, strains, offers: offerRows.results, retiredLinks,
      redirects, entityAliases: [...entityAliases, ...renames.filter(rename => !entityAliases.some(alias =>
        alias.entity_type === rename.entity_type && normalize(alias.observed_name) === normalize(rename.observed_name)
      ))], blockedProducts, includeUnpublished, liveOnly: !historical,
      masterCards: !includeUnpublished && masterCards ? {missing} : undefined});
    if (url.pathname === '/data/published-strains.json') {
      const listings = data.catalog.filter(offer => offer.retailer && offer.strain
        && Number.isFinite(Number(offer.price)) && Number(offer.price) > 0);
      const names = new Set();
      for (const group of catalogModel.groupOffers(listings)) {
        names.add(group.strain);
        for (const offer of group.offers) {
          if (offer.master_strain) names.add(offer.master_strain);
        }
      }
      return Response.json({strains: [...names].sort()}, {
        headers: {'Cache-Control': 'no-store', 'X-MNtrees-Catalog-Source': 'd1'},
      });
    }
    if (historical) {
      const observations = await monthlyMarketPrices(env.CATALOG_DB, data.catalog);
      return Response.json({observations}, {
        headers: {'Cache-Control': 'no-store', 'X-MNtrees-Catalog-Source': 'd1'},
      });
    }
    const routes = {
      '/data/catalog.json': data.catalog,
      '/data/brands.json': data.brands,
      '/data/retailer_locations.json': data.retailers,
      '/data/business_tags.json': data.business_tags,
    };
    return Response.json(routes[url.pathname] ?? {...data, publication_revision: revision}, {
      headers: {'Cache-Control': 'no-store', 'X-MNtrees-Catalog-Source': 'd1'},
    });
  } catch (error) {
    console.error('D1 catalog unavailable', error);
    return new Response('Catalog temporarily unavailable', {status: 503});
  }
}
