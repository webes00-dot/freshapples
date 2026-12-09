import exclusions from '../config/offer-exclusions.json' with { type: 'json' };

const excludedOfferIds = new Set(exclusions.map(entry => entry.offerId));
const excludedSourceProducts = new Set(exclusions.filter(entry => entry.sourceProductId)
  .map(entry => entry.retailerId + '|' + entry.sourceProductId));

export function isExcludedOffer(offer) {
  if (excludedOfferIds.has(offer.id)) return true;
  const retailerId = offer.retailer_id || offer.store_id;
  return [offer.source_product_id, offer.source_id].some(id => id &&
    excludedSourceProducts.has(retailerId + '|' + id));
}
