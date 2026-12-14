"""Read the recreational offers rendered on a public Sweede storefront."""
import json
import re
from urllib.parse import urljoin, urlsplit

from flowhub_adapter import split_brand_and_strain


PLATFORM_STATE = "window.__POT_APOLLO_STATE="
CATEGORIES = {
    "bud": "Flower", "flower": "Flower", "pre-rolls": "Preroll", "pre-roll pack": "Preroll",
    "cartridge": "Vape", "disposable": "Vape", "vape pens": "Vape",
    "concentrates": "Concentrates", "rosin": "Concentrates", "resin": "Concentrates",
}


def dereference(state, pointer):
    return state.get((pointer or {}).get("__ref"), {})


def extract_cards(html, menu_url):
    menu = urlsplit(menu_url)
    path = re.fullmatch(r"/dispensary/([\w-]+)/menu(?:/info)?/?", menu.path)
    if not path or PLATFORM_STATE not in html:
        return []
    try:
        state, _ = json.JSONDecoder().raw_decode(html.split(PLATFORM_STATE, 1)[1].lstrip())
    except ValueError:
        return []
    location = path[1]
    menu_prefix = f"/dispensary/{location}/menu/product/"
    refs = {
        row.get("__ref") for key, value in state.get("ROOT_QUERY", {}).items()
        if key.startswith(f"officeProductList:officeSlug:{location},")
        and ",priceType:recreational," in key
        for row in value.get("list", [])
    }
    offers = []
    for ref in sorted(refs - {None}):
        product = state.get(ref, {})
        slug = product.get("slug") or ""
        title = (product.get("name") or "").strip()
        if (product.get("officeSlug") != location or product.get("isMedicalCustomersOnly") is not False
                or product.get("subscriptionPlanId") is not None or not title or not re.fullmatch(r"[\w-]+", slug)):
            continue
        category_name = (dereference(state, product.get("category")).get("name") or "").casefold()
        category = CATEGORIES.get(category_name)
        if not category:
            continue
        positions = [
            row for row in product.get("positions") or []
            if row.get("rangeFrom") in (None, 1) and isinstance(row.get("quantity"), (int, float))
            and row["quantity"] > 0
        ]
        if len(positions) != 1 or not product.get("id"):
            continue
        position = positions[0]
        price = position.get("specialPrice") if position.get("isSpecial") else position.get("price")
        if type(price) not in (int, float) or not 0 < price < 10000:
            continue
        title = title.lstrip("^* ").strip()
        if not title:
            continue
        maker, strain = split_brand_and_strain(title)
        brand = dereference(state, product.get("brand")).get("name") or maker
        source = f'sweede:{product["id"]}'
        offers.append({
            "url": urljoin(menu_url, menu_prefix + slug), "source_id": source,
            "product_name": title, "brand": brand, "observed_brand": brand, "strain": strain,
            "category": category, "package_g": None, "price": price, "source_method": "sweede_menu_card",
            "stock_status": "listed", "weight_status": "title_explicit",
            "raw_source": {"title": title, "variant_id": source},
        })
    return offers
