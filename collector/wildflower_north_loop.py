"""Read the dated, public North Loop menu highlights for the exact storefront."""

from datetime import datetime, timedelta
import re

from menu_mirrors import BRANDS, CELLS, CENTRAL, LINK, PACK, PRICE, ROWS, advertised_weight, plain
from package_weights import MASS, plausible_price

LICENSE = "MICRO-L25-000627-01-AUR"
SOURCE = "https://twincitycannabis.com/dispensaries/wildflower-north-loop-1/"
MENU = "https://wildflower.cc/locations/north-loop/"
METHOD = "twin_city_cannabis_menu_snapshot"
CATEGORIES = {"Flower":"Flower", "Pre-Rolls":"Preroll", "Vapes":"Vape", "Concentrates":"Concentrates"}
SECTION = re.compile(r"<h3>([^<]+) \(\d+\)</h3>\s*<table>(.*?)</table>", re.S)
PACKAGING = re.compile(rf"^(?:{MASS}|1\s*(?:ct|count))$", re.I)


def offer_rows(html, checked_at, menu):
    if "212 N 2nd St Suite 103, Minneapolis, MN 55401" not in plain(html):
        raise ValueError("North Loop storefront address did not match")
    stamp = re.search(r"Last checked ([A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M) (CST|CDT)\.", html)
    if not stamp:
        raise ValueError("menu observation timestamp missing")
    observed = datetime.strptime(stamp[1], "%b %d, %Y, %I:%M %p").replace(tzinfo=CENTRAL)
    if observed.tzname() != stamp[2] or not timedelta() <= datetime.fromisoformat(checked_at) - observed <= timedelta(hours=30):
        raise ValueError("menu observation timestamp outside the freshness limit")
    offers = {}
    for heading, table in SECTION.findall(html):
        category = CATEGORIES.get(heading)
        if not category or "Price at Wildflower North Loop</th>" not in table:
            continue
        for _, row in ROWS.findall(table):
            cells = CELLS.findall(row)
            if len(cells) != 3:
                continue
            item = LINK.search(cells[0])
            brand = plain(cells[1])
            price_text = PRICE.fullmatch(plain(cells[2]))
            if not item or not price_text or not brand or brand.casefold() in {"house", "unknown"}:
                continue
            product_id = re.fullmatch(r"/#compare/([a-zA-Z0-9-]+)", item[1])
            title = plain(item[2])
            grams = advertised_weight("each", title)
            price = float(price_text[1].replace(",", ""))
            if not product_id or PACK.search(title) or not plausible_price(category, grams, price):
                continue
            names = [field for n in re.split(r"\s+(?:-|\|)\s*|\|\s*", title)
                     if (field := n.strip()) and not PACKAGING.fullmatch(field)]
            if category == "Vape" and len(names)==2 and re.search(MASS, names[0], re.I):
                names = names[1:]
            strain = re.sub(r"^pre[- ]roll\s+", "", " - ".join(names), flags=re.I)
            if not strain:
                continue
            source_id = f"tcc:wildflower-north-loop-1:{product_id[1]}:{grams:g}"
            offers.setdefault(source_id, dict(url=menu, source_id=source_id, product_name=title,
                strain=strain, brand=BRANDS.get(brand, brand), observed_brand=brand, category=category,
                package_g=grams, price=price, source_method=METHOD, weight_status="title_explicit",
                stock_status="not_verified", price_selection="third-party advertised menu price",
                raw_source={"title":title,"weight_label":f"{grams:g}g","observed_price":price,
                            "observation_url":SOURCE,"source_observed_at":observed.isoformat()}))
    return list(offers.values())


def scan(status, fetch):
    report = dict(status, extraction=METHOD, url=SOURCE, connection="failed")
    page = fetch(SOURCE)
    if not page.get("ok") or page.get("url") != SOURCE:
        return [dict(report, http_status=page.get("status"), error="menu snapshot unavailable")], []
    retailer_page = fetch(MENU)
    link = MENU if retailer_page.get("ok") and retailer_page.get("url") == MENU else SOURCE
    try:
        items = offer_rows(page["html"], status["checked_at"], link)
    except ValueError as error:
        return [dict(report, error=str(error))], []
    if not items:
        return [dict(report, error="no eligible dated North Loop menu prices")], []
    return [dict(report, connection="reachable", http_status=200, count=len(items), listing_link=link)], items
