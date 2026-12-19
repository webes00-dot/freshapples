"""Read the public Marijuana Software product feed and Mary Jane's menu."""
import json
import math
import re
import urllib.parse
import urllib.request

from package_weights import MASS, label_grams, plausible_price

LICENSE = "MICRO-L25-001453-01-AUR"
SITE = "https://www.maryjanesdispensary420.com/"
PRODUCTS = "https://api.marijuanasoftwarellc.com/v1/Products"
CATEGORIES = {"flower/bud": "Flower", "pre-roll": "Preroll", "concentrate": "Concentrates"}
ON = {"true", "1", "yes", "on"}
OFF = {"false", "0", "no", "off"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def number(value):
    try:
        x = float(value)
        return x if math.isfinite(x) else None
    except (ValueError, TypeError):
        return None


def extract(rows):
    items = []
    for row in rows:
        if not isinstance(row, dict) or str(row.get("active")).strip().lower() not in ON:
            continue
        if str(row.get("ShowInWebMenu")).strip().lower() in OFF or (number(row.get("quantityInStock")) or 0) <= 0:
            continue
        title = str(row.get("name") or row.get("label") or "").strip()
        category = CATEGORIES.get(str(row.get("producttype", "")).strip().lower())
        if not title or title.casefold() == "sample product" or not category:
            continue
        if category == "Concentrates" and re.search(r"\b(?:cart|cartridge|vape|disposable)\b", title, re.I):
            category = "Vape"
        fields = [cell.strip() for cell in title.split("|")]
        weight = {g for label in re.finditer(MASS, title, re.I) if (g := label_grams(label[0])) is not None}
        amount = number(row.get("price"))
        product_id = str(row.get("productid") or row.get("id") or row.get("sku") or "")
        if len(weight) != 1 or not amount or not re.fullmatch(r"[a-zA-Z0-9_.-]+", product_id):
            continue
        grams = next(iter(weight))
        tax = (number(row.get("Tax1")) or 0) + (number(row.get("Tax2")) or 0)
        tax_included = str(row.get("IncludeTaxInPrice")).strip().lower() in ON
        displayed = round(amount if tax_included else amount * (1 + tax / 100), 2)
        if not plausible_price(category, grams, displayed):
            continue
        strain, brand = "", ""
        if len(fields) >= 4 and re.search(r"-\s*ix\b", fields[0], re.I):
            brand, strain = fields[1:3]
            if strain.lower() == "mixed":
                strain = ""
        elif category == "Flower" and "Emerald Fire Farms" in str(row.get("vendor", "")):
            brand = "Emerald Farms"
            strain = re.sub(r"\s*[-–]?\s*Packaged\s+\d+(?:\.\d+)?\s*g\s*$", "", title, flags=re.I)
        elif match := re.fullmatch(r"Flor\s*-\s*(.+?)\s+Pre[- ]Roll\s+\d+(?:\.\d+)?\s*g", title, re.I):
            brand, strain = "FLÖR", match[1]
        if brand == "RCWM":
            brand = "Redwood County Weed Management"
        items.append(dict(url=SITE+"#menu", source_id="marijuana-software:"+product_id,
                          product_name=title, brand=brand, observed_brand=brand, strain=strain,
                          category=category, package_g=grams, price=displayed, source_method="mary_janes_public_menu",
                          weight_status="title_explicit", stock_status="listed",
                          raw_source={"title":title,"variant_id":product_id,"source_category":row.get("category"),
                                      "observed_price":displayed,"price_basis":"storefront tax-inclusive",
                                      "weight_label":f"{grams:g}g"}))
    return items


def read_products(site, guid, key):
    request = urllib.request.Request(
        PRODUCTS + "?" + urllib.parse.urlencode({"webguid": guid}),
        headers={"Ocp-Apim-Subscription-Key": key, "Origin": site.rstrip("/"),
                 "Content-Type": "application/json"},
    )
    with urllib.request.build_opener(NoRedirect).open(request, timeout=16) as response:
        content = response.read(5_000_001)
    if len(content) > 5_000_000:
        raise ValueError("oversized menu")
    payload = json.loads(content)
    rows = payload.get("products") if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        raise ValueError("unexpected menu format")
    return rows


def scan(status, fetch):
    report = dict(status, extraction="mary_janes_public_menu", connection="failed")
    try:
        page = fetch(SITE)
        if not page.get("ok") or page.get("url") != SITE:
            raise ValueError("storefront unavailable")
        body = page["html"]
        if PRODUCTS not in body or "Battle Lake" not in body:
            raise ValueError("storefront identity changed")
        def setting(name):
            values = set(re.findall(r"\b" + name + r'\s*:\s*"([a-zA-Z0-9-]+)"', body))
            if len(values) != 1:
                raise ValueError("public storefront configuration unavailable")
            return values.pop()
        items = extract(read_products(SITE, setting("webGuid"), setting("subscriptionKey")))
        report.update(connection="reachable", http_status=200, count=len(items))
        return [report], items
    except (OSError, ValueError, TypeError) as error:
        report.update(error=type(error).__name__, http_status=getattr(error, "code", None))
        return [report], []
