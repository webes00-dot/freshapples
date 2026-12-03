import closures from '../config/retailer-closures.json' with { type: 'json' };

const byId = new Map(closures.flatMap(closure => closure.ids.map(id => [id.toUpperCase(), closure])));
const byLabel = new Map(closures.flatMap(closure => closure.labels.map(label => [label, closure])));
const labelKey = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function retailerClosure(record) {
  for (const value of [record.retailer_id, record.store_id, record.license_id, record.source_key, record.id]) {
    const closure = byId.get(String(value ?? '').trim().toUpperCase());
    if (closure) return closure;
  }
  const label = labelKey(record.retailer || record.display_name || record.name);
  const hasMapleGroveAddress = /\bmaple grove\b/.test(labelKey(record.address || record.city));
  const closure = byLabel.get(label) || (hasMapleGroveAddress && byLabel.get(label + ' maple grove'));
  if (closure) return closure;

  for (const value of [record.url, record.menu_url, record.source_menu_url, record.observation_source_url]) {
    if (!value) continue;
    let url;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    const path = url.pathname.toLowerCase().replace(/\/$/, '');
    for (const closure of closures) {
      if (!Object.hasOwn(closure.sourcePaths, host)) continue;
      if (closure.sourcePaths[host].some(prefix => prefix === '/' ? path === '' : path === prefix || path.startsWith(prefix + '/'))) {
        return closure;
      }
    }
  }
  return null;
}

export function withRetailerClosure(record) {
  const closure = retailerClosure(record);
  if (!closure) return record;
  const id = record.license_id || record.source_key || record.id;
  return {
    ...record, name: closure.name, status: 'closed', closure_reason: closure.reason,
    closed_location_alias: id !== closure.canonicalId,
    menu_url: '',
  };
}
