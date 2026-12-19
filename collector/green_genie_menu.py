"""Read fresh, attributed shelf prices from a public Green Genie menu mirror."""

from datetime import datetime, timedelta
from html import unescape
import re
from zoneinfo import ZoneInfo

from package_weights import label_grams, plausible_price

LICENSE = "MICRO-L25-001309-01-AUR"
SITE = "https://greengeniemn.com/shop"
MIRROR = "https://gopherbud.com/stores/green-genie-moorhead/"
CENTRAL = ZoneInfo("America/Chicago")
JANE_PRODUCT = re.compile(r"https://www\.iheartjane\.com/stores/7409/x/products/(\d+)/[a-z0-9-]+")
CATEGORIES = {"flower": "Flower", "pre-rolls": "Preroll", "vapes": "Vape", "concentrates": "Concentrates"}
BRANDS = {"RCWM": "Redwood County Weed Management", "Dizgo": "Dizgo Collective"}
HEADERS = ["Product", "Size", "Shelf", "Out the door", "Unit price", "THC"]


def plain(html):
    return unescape(re.sub(r"<[^>]*>", "", html)).strip()


def offers(html, checked_at):
    if not re.search(r"1321 Center Ave, Moorhead\b", html):
        raise ValueError("store address did not match")
    stamp = re.search(r"prices read (\d{4}-\d{2}-\d{2} \d{2}:\d{2})", html)
    if not stamp:
        raise ValueError("menu observation timestamp missing")
    observed = datetime.fromisoformat(stamp[1]).replace(tzinfo=CENTRAL)
    if not timedelta() <= datetime.fromisoformat(checked_at) - observed <= timedelta(hours=30):
        raise ValueError("menu observation timestamp outside the freshness limit")
    table = re.search(r'<table class="own">(.*?)</table>', html, re.S)
    if not table:
        raise ValueError("menu price table missing")
    headers = re.findall(r'<th scope="col">(.*?)</th>', table[1], re.S)
    if [plain(header) for header in headers] != HEADERS:
        raise ValueError("menu price table columns changed")

    output = []
    category = ""
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table[1], re.S):
        section = re.search(r'id="shelf-([a-z-]+)"', row)
        if section:
            category = CATEGORIES.get(section[1], "")
            continue
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S)
        if not category or len(cells) != len(HEADERS):
            continue
        links = re.findall(r'<a href="([^"]+)">([^<]+)</a>', cells[0])
        if len(links) < 2 or not links[1][0].startswith("/brands/"):
            continue
        url, name = (unescape(value).strip() for value in links[0])
        product = JANE_PRODUCT.fullmatch(url)
        brand = unescape(links[1][1]).strip()
        weight_label = plain(cells[1])
        grams = label_grams(weight_label)
        shelf = re.fullmatch(r"\$(\d+\.\d{2})", plain(cells[2]))
        if not product or not name or not brand or not shelf or not plausible_price(category, grams, float(shelf[1])):
            continue
        title = re.sub(r"\s*\[\d+\s*mg\]$", "", name, flags=re.I) if category == "Vape" else name
        price = float(shelf[1])
        output.append(dict(url=url, source_id=f"jane:7409:{product[1]}:{grams:g}g",
                           product_name=name, strain=title, brand=BRANDS.get(brand, brand), observed_brand=brand,
                           category=category, package_g=grams, price=price,
                           source_method="gopherbud_shelf_price", weight_status="explicit",
                           stock_status="not_verified", price_selection="third-party advertised shelf price",
                           raw_source={"title":name, "weight_label":weight_label, "observed_price":price,
                                       "price_basis":"shelf price before tax", "observation_url":MIRROR,
                                       "source_observed_at":observed.isoformat()}))
    return output


def scan(status, fetch):
    report = dict(status, extraction="gopherbud_shelf_price", connection="failed")
    page = fetch(MIRROR)
    if not page.get("ok") or page.get("url") != MIRROR:
        return [dict(report, http_status=page.get("status"), error="Green Genie menu mirror unavailable")], []
    try:
        rows = offers(page["html"], status["checked_at"])
    except ValueError as error:
        return [dict(report, error=str(error))], []
    if not rows:
        return [dict(report, error="No eligible priced menu records")], []
    return [dict(report, connection="reachable", http_status=200, count=len(rows))], rows
