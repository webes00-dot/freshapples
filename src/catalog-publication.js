import catalogModel from '../catalog-model.js';

export const publicationKey = value => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const compact = value => publicationKey(value).replaceAll(' ', '');
const licenseKey = value => String(value ?? '').trim().toLowerCase();
const namesOf = value => Array.isArray(value) ? value : String(value ?? '').split(/[,;|\n]/);
const brandKey = value => publicationKey(catalogModel.canonicalBrand(value) || value);
const any = (items, predicate) => items.some(value => value && predicate(value));

function keys(values, normalize) {
  return new Set(values.map(normalize).filter(Boolean));
}

export function publicationRules({retailers = [], brands = [], strains = [], redirects = [],
  entityAliases = [], blockedProducts = [], legacyRetailers = [], legacyBrands = []} = {}) {
  const tagged = rows => rows.filter(row => row.do_not_publish === 1);
  const hiddenRetailers = tagged(retailers);
  const hiddenBrands = tagged(brands);
  const hiddenStrains = tagged(strains);
  const aliasesFor = (type, rows, field, normalize) => {
    const primary = keys(rows.map(row => row[field]), normalize);
    return entityAliases.filter(row => row.entity_type === type && primary.has(normalize(row.canonical_name)))
      .map(row => row.observed_name);
  };

  const brandNames = keys(hiddenBrands.flatMap(row => [row.canonical_name, ...namesOf(row.aliases)])
    .concat(aliasesFor('brand', hiddenBrands, 'canonical_name', brandKey)), brandKey);
  for (const row of legacyBrands) {
    const names = [row.name, ...namesOf(row.aliases)];
    if (names.some(name => brandNames.has(brandKey(name)))) {
      for (const name of keys(names, brandKey)) brandNames.add(name);
    }
  }
  const strainNames = keys(hiddenStrains.flatMap(row => [row.canonical_name, ...namesOf(row.aliases)])
    .concat(aliasesFor('strain', hiddenStrains, 'canonical_name', compact)), compact);

  const retailerIds = keys(hiddenRetailers.flatMap(row => [row.source_key, row.license_id]), licenseKey);
  const hiddenRetailerIds = new Set(hiddenRetailers.map(row => row.id));
  for (const row of redirects) {
    if (hiddenRetailerIds.has(row.retailer_id)) retailerIds.add(licenseKey(row.source_key));
  }
  const knownRetailerIds = keys(retailers.flatMap(row => [row.source_key, row.license_id])
    .concat(redirects.map(row => row.source_key)), licenseKey);
  const retailerNames = keys(hiddenRetailers.flatMap(row => [row.display_name, ...namesOf(row.aliases)])
    .concat(aliasesFor('retailer', hiddenRetailers, 'display_name', publicationKey)), publicationKey);
  const retailerAddresses = keys(hiddenRetailers.map(row => row.address), publicationKey);
  const retailerHosts = keys(hiddenRetailers.flatMap(row => [row.menu_url, row.website_url]), storefront);
  for (const row of legacyRetailers) {
    if (any([row.id, row.license_id, row.source_key], id => retailerIds.has(licenseKey(id)))) {
      for (const name of keys([row.name, ...namesOf(row.retailer_aliases)], publicationKey)) retailerNames.add(name);
      for (const address of keys([row.address, row.map_address], publicationKey)) retailerAddresses.add(address);
      for (const host of keys([row.menu_url, row.website_url, row.url], storefront)) retailerHosts.add(host);
    }
  }
  // A chain can have an alias, address, or storefront in common across locations.
  // Prefer known IDs, and only use fallback keys unique to the withheld locations.
  for (const row of retailers.filter(row => row.do_not_publish !== 1)) {
    for (const name of keys([row.display_name, ...namesOf(row.aliases)], publicationKey)) retailerNames.delete(name);
    retailerAddresses.delete(publicationKey(row.address));
    for (const host of keys([row.menu_url, row.website_url], storefront)) retailerHosts.delete(host);
  }
  for (const row of legacyRetailers) {
    if (any([row.id, row.license_id, row.source_key], id => retailerIds.has(licenseKey(id)))) continue;
    for (const name of keys([row.name, ...namesOf(row.retailer_aliases)], publicationKey)) retailerNames.delete(name);
    for (const address of keys([row.address, row.map_address], publicationKey)) retailerAddresses.delete(address);
    for (const host of keys([row.menu_url, row.website_url, row.url], storefront)) retailerHosts.delete(host);
  }
  const productKeys = new Set(blockedProducts.map(row => row.source_key));
  const brandHidden = value => brandNames.has(brandKey(value));
  const strainHidden = value => strainNames.has(compact(value));
  const retailerHidden = ({ids = [], names = [], addresses = [], urls = []}) => {
    if (any(ids, id => retailerIds.has(licenseKey(id)))) return true;
    if (any(ids, id => knownRetailerIds.has(licenseKey(id)))) return false;
    return any(names, name => retailerNames.has(publicationKey(name))) ||
      any(addresses, address => retailerAddresses.has(publicationKey(address))) ||
      any(urls, url => retailerHosts.has(storefront(url)));
  };
  const offerHidden = (row, productKey) =>
    any([productKey, row.id, row.id && 'scanner:' + row.id], key => productKeys.has(key)) ||
    any([row.brand, row.brand_family, row.menu_brand, row.observed_brand, row.advertised_brand], brandHidden) ||
    any([row.strain, row.master_strain, row.menu_strain, row.observed_strain], strainHidden) ||
    retailerHidden({ids: [row.retailer_id, row.store_id, row.retailer_key, row.license_id],
      names: [row.retailer], addresses: [row.address], urls: [row.url, row.source_category_url]});
  return {active: Boolean(hiddenBrands.length || hiddenStrains.length || hiddenRetailers.length),
    brandHidden, strainHidden, retailerHidden, offerHidden};
}

function storefront(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.hostname.replace(/^www\./, '').toLowerCase() : '';
  } catch {
    return '';
  }
}

export const publicationState = `SELECT revision,
    EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1
      UNION ALL SELECT 1 FROM retailers WHERE do_not_publish = 1
      UNION ALL SELECT 1 FROM strains WHERE do_not_publish = 1) AS has_hidden
    FROM catalog_publication_state WHERE id = 1`;

export const publicationQueries = [
  "SELECT source_key, retailer_id FROM catalog_retailer_redirects",
  "SELECT lower(trim(entity_type)) AS entity_type, observed_name, canonical_name FROM entity_aliases WHERE lower(trim(action)) IN ('canonical','normalize')",
  `SELECT p.source_key FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN retailers r ON r.id = p.retailer_id
    LEFT JOIN strains s ON s.id = p.canonical_strain_id
    WHERE b.do_not_publish = 1 OR r.do_not_publish = 1 OR s.do_not_publish = 1`,
];

export function filterMarketHistory(path, data, hasHidden) {
  if (!hasHidden) return data;
  // Daily summaries cannot be recalculated under the current listing exclusions.
  // Explicitly archived monthly aggregates and external references stand on their own.
  if (path.endsWith('/market-price-history.json')) return {...data, days: {}};
  const observations = (data.observations || []).filter(row => row.archived_aggregate === true ||
    (row.url && !/^mntrees\b/i.test(row.source || '')));
  return {...data, observations};
}

export async function loadPublicationRules(env, request) {
  const baseline = await env.ASSETS.fetch(new Request(new URL('/data/site-data.json', request.url)));
  if (!baseline.ok) throw Error('Catalog unavailable');
  const [snapshot, results] = await Promise.all([baseline.json(), env.CATALOG_DB.batch([
    'SELECT id, source_key, license_id, display_name, address, menu_url, website_url, aliases, do_not_publish FROM retailers',
    'SELECT canonical_name, aliases, do_not_publish FROM brands WHERE do_not_publish = 1',
    'SELECT canonical_name, aliases, do_not_publish FROM strains WHERE do_not_publish = 1',
    ...publicationQueries,
  ].map(sql => env.CATALOG_DB.prepare(sql)))]);
  const [retailers, brands, strains, redirects, entityAliases, blockedProducts] = results.map(row => row.results);
  return publicationRules({retailers, brands, strains, redirects, entityAliases, blockedProducts,
    legacyRetailers: snapshot.retailers, legacyBrands: snapshot.brands});
}

export async function publicationAsset(request, env, state) {
  const response = await env.ASSETS.fetch(request);
  if (!response.ok || !state.has_hidden) return response;
  const [data, rules] = await Promise.all([response.json(),
    new URL(request.url).pathname.endsWith('/review_candidates.json') ? loadPublicationRules(env, request) : null]);
  const path = new URL(request.url).pathname;
  return Response.json(rules ? {
    ...data, candidates: (data.candidates || []).filter(row => !rules.offerHidden(row)),
  } : filterMarketHistory(path, data, state.has_hidden), {headers: {'Cache-Control': 'no-store'}});
}
