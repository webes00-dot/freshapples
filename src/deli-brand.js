import catalogModel from '../catalog-model.js';

export const unconfirmedBrand = 'Brand not confirmed';
export const isDeliBrandLabel = catalogModel.isDeliBrandLabel;
export const isUnknownBrand = value => !String(value ?? '').trim() || isDeliBrandLabel(value)
  || /^(?:unknown(?: brand)?|brand not confirmed|no brand|unbranded|n\/a)$/i.test(String(value).trim());

const brandFields = ['brand', 'menu_brand', 'brand_family', 'observed_brand'];
// Weedmaps titles commonly use "Cultivar | Buds | 3.5g", even when
// the actual brand is provided in separate structured metadata.
const hasBudsTitleField = value => String(value ?? '').includes('|')
  && String(value).split('|').some(isDeliBrandLabel);
export const hasDeliBrandLabel = offer => isDeliBrandLabel(offer.source_brand_label)
  || brandFields.some(field => isDeliBrandLabel(offer[field]))
  || [offer.product_name, offer.raw_scanned_product_name, offer.raw_source?.title,
    offer.raw_source?.observed_title].some(hasBudsTitleField);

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
