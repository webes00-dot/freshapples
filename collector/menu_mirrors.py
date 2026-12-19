"""Read fresh, location-matched advertised shelf prices from public menu mirrors."""

from datetime import datetime, timedelta
from html import unescape
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from package_weights import MASS, label_grams, plausible_price

SOURCE = "gopherbud_shelf_price"
CENTRAL = ZoneInfo("America/Chicago")
CATEGORIES = {"flower":"Flower", "pre-rolls":"Preroll", "vapes":"Vape", "concentrates":"Concentrates"}
HEADERS = ["Product", "Size", "Shelf", "Out the door", "Unit price", "THC"]
BRANDS = {"RCWM":"Redwood County Weed Management", "Dizgo":"Dizgo Collective",
          "Good Green":"Good Greens", "North Park":"Northpark Cannabis"}
TABLE = re.compile(r'<table class="own">(.*?)</table>', re.S)
ROWS = re.compile(r"<tr\b([^>]*)>(.*?)</tr>", re.S)
CELLS = re.compile(r"<td\b[^>]*>(.*?)</td>", re.S)
LINK = re.compile(r'<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)</a>')
PACK = re.compile(r"\b([2-9]|[1-9][0-9]+)\s*[- ]?\s*(?:ct|pk|pack|count)s?\b", re.I)
PRICE = re.compile(r"^\$(\d+(?:,\d{3})*\.\d{2})$")
TRAILER = re.compile(r"\s*[,|-]\s*(?:buds|big buds|flower|pre[- ]rolls?|1\s*ct)\s*$", re.I)
MIXED = re.compile(r"\b(?:hybrid|indica|sativa)(?:\s+dominant)?\s+(?:flower|pre[- ]rolls?)$", re.I)

# License, exact mirror storefront address, and the retailer's location-specific menu.
STORES = {
    "MICRO-L25-000490-01-AUR": ("cali-cannabis-minneapolis", "2945 Hennepin Ave S, Minneapolis 55408", "https://calimn.com/shop/"),
    "MICRO-L25-001374-01-AUR": ("green-2-go-hastings", "2103 Vermillion St, Hastings 55033", "https://green-2-go.com/menu/"),
    "MICRO-L25-000505-01-AUR": ("high-fidelity-green-grass-luverne", "206 W Main St, Luverne 56156", "https://hfcannabis.com/store/"),
    "MICRO-L25-000860-01-AUR": ("jazz-cabbage-st-paul", "245 7th Street E, St. Paul 55101", "https://jazz-cabbage.com/shop"),
    "MICRO-L25-000679-01-AUR": ("lake-daze-hopkins", "502 Mainstreet, Hopkins 55343", "https://lakedaze.com/?meadowQuery=#shop"),
    "MICRO-L25-001612-01-AUR": ("lake-superior-dispensary-duluth", "1019 W Central Entrance Road, Suite D, Duluth 55811", "https://lakesuperiordispensary.org/"),
    "MEZZO-L24-000300-02-AUR": ("mnloon-lakeville", "8337 210th St W, Lakeville 55044", "https://www.dutchie.com/dispensary/mnloon-lakeville/menu"),
    "MICRO-L25-001064-01-AUR": ("mn-loon-dispensary-minneapolis", "2801 Lyndale Ave S, Minneapolis 55408", "https://dutchie.com/embedded-menu/mnloon-minneapolis"),
    "MEZZO-L24-000300-01-AUR": ("mnloon-st-paul", "608 Snelling Ave S, St. Paul 55116", "https://dutchie.com/embedded-menu/mnloon-st-paul-1"),
    "MICRO-L24-000028-02-AUR": ("munch-cannabis-company-hinckley", "25246 Rice Rd, Hinckley 55037", "https://www.munch-cannabis.info/products/"),
    "MICRO-L25-001288-01-AUR": ("really-dope-st-paul", "162 Dale St N, St. Paul 55102", "https://www.really-dope.com/st-paul"),
    "MICRO-L25-000902-02-AUR": ("theory-wellness-of-mn-st-paul", "1915 Suburban Avenue, St. Paul 55119", "https://theorywellness.org/minnesota-dispensary/st-paul-dispensary/"),
    "MICRO-L25-000558-01-AUR": ("two-harbors-cannabis-two-harbors", "629 7th Avenue, Suite 11, Two Harbors 55616", "https://twoharborscannabis.com/"),
    "MICRO-L25-000612-01-AUR": ("wildflower-northeast-minneapolis", "326 Central Ave SE, Minneapolis 55414", "https://wildflower.cc/locations/northeast-minneapolis/"),
}


def plain(html):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]*>", "", html))).strip()


def advertised_weight(weight, title):
    grams = label_grams(weight)
    title_sizes = {n for m in re.finditer(MASS, title, re.I) if (n := label_grams(m[0]))}
    if grams:
        return grams
    if weight in {"each", "—", ""} and len(title_sizes) == 1 and not PACK.search(title):
        return title_sizes.pop()
    return None


def strain_name(title, brand):
    fields = [part.strip() for part in re.split(r"\s*\|\s*|\s*,\s*|\s+-\s+", title)]
    if len(fields) >= 3 and fields[0].casefold().endswith("-ix") and fields[1].casefold() == brand.casefold():
        return fields[2]
    prefix = re.sub(r"[^a-z0-9]", "", fields[0].casefold())
    brand_key = re.sub(r"[^a-z0-9]", "", brand.casefold())
    if len(fields) > 1 and prefix == brand_key:
        fields.pop(0)
    name = " - ".join(fields)
    name = re.sub(rf"\s*\(\s*{MASS}\s*\)\s*$", "", name, flags=re.I)
    name = re.sub(r"\s*[-,]\s*(?:bulk flower|deli flower|pre[- ]rolls?)$", "", name, flags=re.I)
    name = TRAILER.sub("", name)
    return MIXED.sub("", name).strip(" -,")


def offer_rows(body, checked_at, slug, address, public_menu):
    mirror = f"https://gopherbud.com/stores/{slug}/"
    if address.casefold() not in plain(body).casefold():
        raise ValueError("mirror address did not match the target")
    stamp = re.search(r"prices read (\d{4}-\d{2}-\d{2} \d{2}:\d{2})", body)
    if not stamp:
        raise ValueError("menu observation timestamp missing")
    observed_at = datetime.fromisoformat(stamp[1]).replace(tzinfo=CENTRAL)
    if not timedelta() <= datetime.fromisoformat(checked_at) - observed_at <= timedelta(hours=30):
        raise ValueError("menu observation timestamp outside the freshness limit")
    table = TABLE.search(body)
    if not table or [plain(x) for x in re.findall(r'<th scope="col">(.*?)</th>', table[1], re.S)] != HEADERS:
        raise ValueError("menu shelf-price table unavailable or changed")

    category = ""
    rows = {}
    for attrs, row in ROWS.findall(table[1]):
        if section := re.search(r'id="shelf-([a-z-]+)"', row):
            category = CATEGORIES.get(section[1], "")
            continue
        ident = re.search(r'\bid="item-([a-z0-9]{10})"', attrs)
        cells = CELLS.findall(row)
        if not category or not ident or len(cells) != len(HEADERS):
            continue
        links = LINK.findall(cells[0])
        if len(links) < 2 or not links[1][0].startswith("/brands/"):
            continue
        product_url, title = (unescape(x).strip() for x in links[0])
        if urlsplit(product_url).scheme != "https":
            continue
        brand = unescape(links[1][1]).strip()
        weight = plain(cells[1])
        grams = advertised_weight(weight, title)
        shelf = PRICE.fullmatch(plain(re.sub(r"\bwas\s*<(?:del|s)\b[^>]*>.*?</(?:del|s)>", "", cells[2], flags=re.I|re.S)))
        if not title or not brand or not shelf:
            continue
        price = float(shelf[1].replace(",", ""))
        if not plausible_price(category, grams, price):
            continue
        named_strain = strain_name(title, brand).strip()
        if not named_strain:
            continue
        source_id = f"gopherbud:{slug}:{ident[1]}"
        rows.setdefault(source_id, dict(url=public_menu, source_id=source_id,
            product_name=title, strain=named_strain, brand=BRANDS.get(brand, brand), observed_brand=brand,
            category=category, package_g=grams, price=price, source_method=SOURCE,
            weight_status="title_explicit" if weight in {"each", "—", ""} else "explicit",
            stock_status="not_verified", price_selection="third-party advertised shelf price",
            raw_source={"title":title,"weight_label":f"{grams:g}g","observed_price":price,
                        "price_basis":"shelf price before tax","observation_url":mirror,
                        "original_product_url":product_url,"source_observed_at":observed_at.isoformat()}))
    return list(rows.values())


def scan(status, fetch):
    slug, address, menu = STORES[status["license"]]
    source = f"https://gopherbud.com/stores/{slug}/"
    report = dict(status, extraction=SOURCE, url=source, connection="failed")
    page = fetch(source)
    if not page.get("ok") or page.get("url") != source:
        return [dict(report, http_status=page.get("status"), error="menu mirror unavailable")], []
    retailer_page = fetch(menu)
    public_menu = menu if retailer_page.get("ok") and urlsplit(retailer_page["url"]).hostname == urlsplit(menu).hostname else source
    try:
        rows = offer_rows(page["html"], status["checked_at"], slug, address, public_menu)
    except ValueError as error:
        return [dict(report, error=str(error))], []
    if not rows:
        return [dict(report, error="no eligible shelf prices with brand and weight evidence")], []
    return [dict(report, connection="reachable", http_status=200, count=len(rows), listing_link=public_menu)], rows
