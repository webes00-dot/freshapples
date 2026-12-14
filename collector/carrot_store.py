"""Read Carrot's public location-specific web menu for configured retailers."""
import json
import re
import urllib.request
from urllib.parse import urlsplit

from package_weights import MASS, label_grams, plausible_price

API = "https://api.nevada.getcarrot.io/api/v1"
STORES = {"https://zhdispensary.com/store/le-roy": (1, "Le Roy", "55951")}
TYPES = {"flower": "Flower", "preroll": "Preroll", "carts": "Vape", "concentrate": "Concentrates"}


class SameEndpoint(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(path, key, origin, query=None):
    headers = {"Carrot-Space-Key": key, "Origin": origin, "Content-Type": "application/json"}
    data = json.dumps(query).encode() if query else None
    req = urllib.request.Request(API + path, headers=headers, data=data)
    with urllib.request.build_opener(SameEndpoint).open(req, timeout=20) as response:
        body = response.read(8_000_001)
    if len(body) > 8_000_000:
        raise ValueError("oversized response")
    return json.loads(body)


def product(item, origin, location):
    category = TYPES.get(item.get("masterCategorySlug"))
    title = item.get("name") or ""
    slug = item.get("slug") or ""
    price = item.get("option1Price")
    qty = item.get("qty")
    if (not category or item.get("locationId") != location or not item.get("id")
            or type(qty) not in (int, float) or qty <= 0 or str(item.get("option1Name")) != "1"
            or type(price) not in (int, float) or not re.fullmatch(r"[a-zA-Z0-9_-]+", slug)
            or not title or re.search(r"\b(?:edibles?|gummies|beverages?|batteries|battery)\b", title, re.I)):
        return
    sizes = {label_grams(m[0]) for m in re.finditer(MASS, title, re.I)}
    counts = {int(n) for n in re.findall(r"\b(\d+)\s*(?:ct|pk|pack)\b", title, re.I)}
    if len(sizes) > 1 or len(counts) > 1:
        return
    grams = next(iter(sizes), item.get("unitWeight"))
    if type(grams) not in (int, float):
        return
    count = next(iter(counts), 1)
    if count > 1 and sizes:
        total = item.get("unitWeight")
        if not (category == "Preroll" and type(total) in (int, float) and abs(grams * count - total) < .001):
            return
        grams = total
    if not plausible_price(category, grams, price):
        return
    fields = [p.strip() for p in title.split("|")]
    brand = (item.get("brand") or "").strip()
    strain = fields[0] if len(fields) > 1 else ""
    if len(fields) >= 3 and brand.lower().endswith("-ix"):
        brand, strain = fields[:2]
    elif len(fields) >= 3 and re.fullmatch(r"(?:Eighth Ounce Jar Dried )?Flower(?:\s*-IX)?", fields[0], re.I):
        strain = fields[1]
    if brand == "RCWM":
        brand = "Redwood County Weed Management"
    if not strain:
        return
    source = f"carrot:{location}:{item['id']}"
    return dict(url=f"{origin}/store/product/{slug}/?locId={location}", source_id=source,
                product_name=title, observed_product_name=title, brand=brand, observed_brand=brand,
                strain=strain, category=category, package_g=grams, price=price, source_method="retail_menu_row",
                weight_status="advertised_variant", stock_status="listed",
                raw_source=dict(title=title, weight_label=f"{grams:g}g", variant_id=source, observed_price=price))


def scan(status, fetch):
    url = status["url"].rstrip("/")
    location, name, zipcode = STORES[url]
    origin = "https://" + urlsplit(url).netloc
    report = dict(status, connection="failed", extraction="carrot_menu")
    try:
        page = fetch(url + "/")
        if not page.get("ok") or page["url"].rstrip("/") != url:
            raise ValueError("unavailable storefront")
        html = page["html"]
        key, = set(re.findall(r"""CARROT_SPACE_KEY\s*=\s*["'](sp_[\w-]+)["']""", html))
        if API not in html or f"locId={location}" not in html:
            raise ValueError("configuration mismatch")
        locations = request("/store/locations", key, origin)["locations"]
        if not any(loc["id"] == location and loc["name"] == name and loc["enabled"] == "StaffAndCustomers"
                   and zipcode in loc["addressLine2"] and "MN" in loc["addressLine2"] for loc in locations):
            raise ValueError("location mismatch")
        records = {}
        total = None
        for number in range(1, 51):
            query = {"searches":[{"q":"*", "query_by":"name", "page":number, "per_page":100}]}
            result, = request(f"/store/search-products?locId={location}&platform=web", key, origin, query)["results"]
            if total is None:
                total = result["found"]
            if result["page"] != number or result["found"] != total or result.get("search_cutoff"):
                raise ValueError("inconsistent pagination")
            for hit in result["hits"]:
                row = hit["document"]
                records[row["id"]] = row
            if len(records) == total:
                break
            if not result["hits"]:
                raise ValueError("incomplete menu")
        else:
            raise ValueError("page limit")
        items = [offer for row in records.values() if (offer := product(row, origin, location))]
        report.update(connection="reachable", http_status=200, rows_read=len(records), count=len(items))
        return [report], items
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        report.update(error=type(error).__name__, http_status=getattr(error,"code",None))
        return [report], []
