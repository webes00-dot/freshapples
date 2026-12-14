"""Read current offers from the public Tymber/BLAZE category pages."""
import json
import re
from urllib.parse import urljoin, urlsplit

from package_weights import label_grams


PLATFORM_MARKER = "tymber-s3.imgix.net"
NEXT_DATA = re.compile(r'<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
LINK = re.compile(r'<a\b[^>]*\bhref="([^"]+)"', re.I)
CATEGORIES = {
    "deli-style-flower": "Deli Flower", "pre-pack-flower": "Flower", "preroll": "Preroll",
    "concentrate": "Concentrates", "vape-pens": "Vape", "cartridge": "Vape",
    "flower": "Flower", "pre-packed-flower": "Flower", "deli-flower": "Deli Flower", "shake": "Flower",
    "prerolls": "Preroll", "pre-roll": "Preroll", "pre-rolls": "Preroll", "pre-rolls-minis": "Preroll",
    "vape": "Vape", "vapes": "Vape", "cartsvapes": "Vape", "cartridges": "Vape", "disposables": "Vape",
    "concentrates": "Concentrates",
}
DELI_SIZES = {"GRAM": "1 g", "ONE_EIGHTTH": "1/8 oz", "QUARTER": "1/4 oz", "HALF": "1/2 oz", "OUNCE": "1 oz"}


def category_pages(html, menu_url):
    base = urlsplit(menu_url)
    path = base.path.rstrip("/")
    if path and not path.endswith(("/shop", "/menu")) and base.hostname != "shop.mnthc.co":
        return []
    if not ((PLATFORM_MARKER in html and NEXT_DATA.search(html)) or
            (not path and "staging.tymber.io/assets/" in html)):
        return []
    urls = {}
    for href in LINK.findall(html):
        page = urlsplit(urljoin(menu_url, href))
        if page.scheme != "https" or page.netloc != base.netloc:
            continue
        prefix = path or "/" + page.path.strip("/").split("/")[0]
        if (not path and prefix not in ("/menu", "/shop")) or not page.path.startswith(prefix + "/categories/"):
            continue
        slug = page.path.rstrip("/").removeprefix(prefix + "/categories/")
        if slug in CATEGORIES:
            urls[slug] = page._replace(query="", fragment="").geturl()
    return list(urls.values())


def extract_cards(html, category_url):
    page = urlsplit(category_url)
    category_slug = page.path.rstrip("/").rsplit("/", 1)[-1]
    category = CATEGORIES.get(category_slug)
    match = NEXT_DATA.search(html)
    if not category or not match:
        return [], {}
    try:
        payload = json.loads(match[1])
        props = payload["props"]["pageProps"]
        data = props["products"]["data"]
        source_category = props["category"]["attributes"]
    except (KeyError, TypeError, ValueError):
        return [], {}
    if (payload.get("page") != "/[shop]/categories/[category]"
            or source_category.get("slug") != category_slug or source_category.get("is_active") is not True):
        return [], {}
    prefix = page.path.split("/categories/", 1)[0] + "/products/"
    offers = []
    for row in data.get("objects") or []:
        fields = row.get("attributes") or {}
        if (row.get("type") != "products" or not row.get("id") or fields.get("is_active") is not True
                or fields.get("in_stock") is not True or fields.get("hide_from_menu") or fields.get("is_deleted")):
            continue
        title = (fields.get("name") or "").strip()
        link = urlsplit(urljoin(category_url, fields.get("store_url") or ""))
        if not title or link.scheme != "https" or link.netloc != page.netloc or not link.path.startswith(prefix):
            continue
        rel = row.get("relationships") or {}
        brand_data = (rel.get("brand") or {}).get("data") or {}
        brand = (brand_data.get("attributes") or {}).get("name") or ""
        source = f'tymber:{row["id"]}'
        if category == "Deli Flower":
            variants = [(entry, DELI_SIZES[entry["weight_key"]]) for entry in fields.get("weight_prices") or []
                        if entry.get("weight_key") in DELI_SIZES]
        else:
            variants = [({"price": fields.get("unit_price"), "discount_price": fields.get("discount_price")}, None)]
        for variant, weight in variants:
            price = variant.get("discount_price") or variant.get("price") or {}
            cents = price.get("amount")
            if price.get("currency", "").lower() != "usd" or type(cents) is not int or not 0 < cents < 1_000_000:
                continue
            source_id = source + ":" + weight if weight else source
            offers.append({
                "url": link._replace(query="", fragment="").geturl(), "source_id": source_id,
                "product_name": title, "observed_product_name": title, "brand": brand, "observed_brand": brand,
                "strain": (fields.get("strain") or "").strip(), "category": category, "package_g": label_grams(weight),
                "price": cents / 100, "source_method": "tymber_category_menu",
                "stock_status": "listed", "weight_status": "advertised_variant" if weight else "title_explicit",
                "raw_source": {"title": title, "weight_label": weight, "variant_id": source_id},
            })
    return offers, data.get("meta") or {}
