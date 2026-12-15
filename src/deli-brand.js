import catalogModel from '../catalog-model.js';

export const unconfirmedBrand = 'Brand not confirmed';
export const isDeliBrandLabel = catalogModel.isDeliBrandLabel;
export const isUnknownBrand = value => !String(value ?? '').trim() || isDeliBrandLabel(value)
  || /^(?:unknown(?: brand)?|brand not confirmed|no brand|unbranded|n\/a)$/i.test(String(value).trim());

const brandFields = ['brand', 'menu_brand', 'brand_family', 'observed_brand'];
export const hasDeliBrandLabel = offer => isDeliBrandLabel(offer.source_brand_label)
  || brandFields.some(field => isDeliBrandLabel(offer[field]));

// Preserve the source designation separately. Do not infer a cultivator from
// strain alone, nor allow a product format to become a manufacturer.
export function normalizeDeliBrand(offer) {
  if (!hasDeliBrandLabel(offer)) return offer;
  const brand = brandFields.map(field => offer[field]).find(value => !isUnknownBrand(value));
  return {
    ...offer,
    ...Object.fromEntries(brandFields.filter(field => isDeliBrandLabel(offer[field])).map(field => [field, ''])),
    brand: brand || unconfirmedBrand,
    source_brand_label: 'Buds',
    category: 'Flower',
    product_variant: 'Deli Style',
  };
}
