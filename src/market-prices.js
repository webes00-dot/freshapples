import catalogModel from '../catalog-model.js';
import { catalogLinkKey } from './scanner-retired-links.js';

// Use the most recent observation for each listing in a month so frequent
// scans do not give a product more weight in the median. SQLite takes the
// price and URL from the row with the single max() timestamp.
const SCANNER_MONTHS = `
SELECT substr(product_key, 9) AS id, retailer_key, source_url,
       max(observed_at) AS observed_at, price_cents
FROM price_observations
WHERE observed_at >= date('now', 'start of month', '-11 months')
  AND product_key LIKE 'scanner:%' AND price_cents > 0
GROUP BY product_key, retailer_key, substr(observed_at, 1, 7)`;

const unavailable = /^(?:coming_soon|hidden|removed|unavailable|inactive|out_of_stock|sold_out)$/i;
const listingId = (retailer, id) => JSON.stringify([retailer, id]);

export async function monthlyMarketPrices(db, catalog) {
  const {results: history} = await db.prepare(SCANNER_MONTHS).all();
  const eligible = new Map();

  for (const offer of catalog) {
    if (!offer.id || offer.record_status === 'advertised_future_menu' || offer.size_verification_note ||
        unavailable.test(offer.availability_status || '') || unavailable.test(offer.stock_status || '')) continue;
    const form = catalogModel.typeOf(offer);
    if (!form) continue;
    const {total: grams, inconsistent} = catalogModel.packOf(offer);
    if (!grams || inconsistent) continue;
    const categories = new Set([
      form, catalogModel.extractFormOf(offer, form), catalogModel.priceCategoryOf(offer, form)
    ]);
    categories.delete('Puck');
    const urls = new Set([offer.url, offer.observation_source_url].map(catalogLinkKey).filter(Boolean));
    const listing = {offer, grams, categories, urls, months: new Map()};
    for (const retailer of new Set([offer.retailer_id, offer.store_id].filter(Boolean))) {
      eligible.set(listingId(retailer, offer.id), listing);
    }
  }

  function record(listing, date, price) {
    if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(date || '') || !Number.isFinite(price) || price <= 0) return;
    const month = date.slice(0, 7);
    const previous = listing.months.get(month);
    if (!previous || date >= previous.date) listing.months.set(month, {date, price: price / listing.grams});
  }

  for (const row of history) {
    const listing = eligible.get(listingId(row.retailer_key, row.id));
    if (listing && listing.urls.has(catalogLinkKey(row.source_url))) {
      record(listing, row.observed_at, row.price_cents / 100);
    }
  }
  const groups = new Map();
  for (const listing of new Set(eligible.values())) {
    const {offer, categories, months} = listing;
    record(listing, offer.checked_at, Number(offer.analytics_price ?? offer.price));
    for (const [month, {price}] of months) {
      for (const category of categories) {
        if (!category) continue;
        const key = JSON.stringify([month, category]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(price);
      }
    }
  }

  return [...groups].map(([key, prices]) => {
    const [month, category] = JSON.parse(key);
    prices.sort((a, b) => a - b);
    const middle = Math.floor(prices.length / 2);
    const median = prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2;
    return {month, category, price_per_gram: Number(median.toFixed(2)), offers: prices.length};
  }).sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category));
}
