"""Read the public MN Grass Hero menu for the Rice storefront."""

import re

from mary_janes_menu import OFF, ON, PRODUCTS, number, read_products
from package_weights import MASS, label_grams, plausible_price

LICENSE = "MICRO-L25-000414-01-AUR"
SITE = "https://mngrasshero.com/"
SCRIPT = SITE + "assets/js/plugin-loader.js"
METHOD = "grass_hero_public_menu"
PACKAGE = re.compile(rf"({MASS})\s+(?:bag|pack|jar)\b", re.I)
PACK = re.compile(r"^(\d+)\s*(?:ct|count)$", re.I)
VAPE_SUFFIX = re.compile(rf"\s+{MASS}\s+(?:hash\s+)?(?:live\s+)?(?:rosin|resin|distillate)\s+(?:vape|cart|pen)$", re.I)


def storefront_settings(html, script):
    guid = re.search(r"""\bwindow\.API_PLUGIN_ID\s*=\s*['"]([a-f0-9-]{36})['"]""", html)
    guid = guid or re.search(r"""\bLIVE_API_GUID[^\n]+\|\|\s*['"]([a-f0-9-]{36})['"]""", script)
    key = re.search(r"""\bLIVE_API_KEY\s*=\s*['"]([a-zA-Z0-9-]+)['"]""", script)
    if not guid or not key or PRODUCTS not in script:
        raise ValueError("public storefront configuration changed")
    return guid[1], key[1]


def online(row):
    if any(str(row.get(k, "")).strip().lower() in OFF for k in ("active","ShowInWebMenu")):
        return False
    if any(str(row.get(k, "")).strip().lower() in ON for k in ("archived","Archived","isArchived","IsArchived")):
        return False
    if str(row.get("status") or row.get("Status") or "").strip().lower() in {"inactive","archived","disabled","deleted","unavailable"}:
        return False
    qty = number(row.get("quantityInStock")) or 0
    return qty > max(0, number(row.get("WebMenuRestockQty")) or 0)


def extract(rows):
    offers = []
    for row in rows:
        if not isinstance(row, dict) or not online(row):
            continue
        kind = str(row.get("producttype") or "").strip().lower()
        label = str(row.get("category") or "").strip().lower()
        category = {("flower/bud", "cannabis flower (packaged)"):"Flower", ("extract", "vapes"):"Vape"}.get((kind,label))
        name = str(row.get("name") or "").strip()
        variant = str(row.get("productid") or "")
        if not category or not name or not re.fullmatch(r"[a-zA-Z0-9_.-]+", variant):
            continue

        fields = [field.strip() for field in name.split("|")]
        weights = {g for m in re.finditer(MASS, name, re.I) if (g := label_grams(m[0]))}
        if not weights and category == "Flower":
            weights = {g for m in PACKAGE.finditer(str(row.get("description") or "")) if (g := label_grams(m[1]))}
        if len(weights) != 1:
            continue
        grams = next(iter(weights))

        brand = ""
        strain = str(row.get("strain") or "").strip()
        title = name
        if len(fields) >= 3 and re.search(r"-\s*ix\b", fields[0], re.I):
            brand, strain = fields[1:3]
            if strain.lower() == "mixed" and category == "Vape" and len(fields) >= 6 and label_grams(fields[3]) and PACK.fullmatch(fields[-1]):
                strain = fields[4]
            if re.match(r"pre[- ]?rolls?\b", fields[0], re.I):
                if not (pack := PACK.fullmatch(fields[-1])):
                    continue
                category = "Preroll"
                count = int(pack[1])
                grams = round(grams * count, 5)
                if grams == .99 and count == 3:
                    grams = 1
                title = f"{strain} | {brand} | Pre-roll | {grams:g} g total"
        elif category == "Vape":
            if (vendor := str(row.get("vendor") or "")) == "Elevate Botanicals LLC" and VAPE_SUFFIX.search(name):
                brand = "Elevate Botanicals"
                strain = VAPE_SUFFIX.sub("", name)
            else:
                strain = ""

        amount = number(row.get("price"))
        if not strain or strain.lower() in {"mixed", "various strains"} or not amount or not plausible_price(category, grams, amount):
            continue
        offers.append(dict(url=SITE+"#menu", source_id="marijuana-software:"+variant, product_name=title,
                           brand=brand, observed_brand=brand, strain=strain, category=category,
                           package_g=grams, price=amount, source_method=METHOD, stock_status="listed",
                           weight_status="advertised_variant", price_selection="advertised shelf price",
                           raw_source={"title":title,"observed_title":name,"variant_id":variant,
                                       "source_category":label,"observed_price":amount,
                                       "price_basis":"shelf price before tax","weight_label":f"{grams:g}g"}))
    return offers


def scan(status, fetch):
    report = dict(status, extraction=METHOD, connection="failed")
    try:
        home = fetch(SITE)
        if not home.get("ok") or home.get("url") != SITE or "1331 105th St NW" not in home.get("html",""):
            raise ValueError("Rice storefront identity changed or unavailable")
        html = home["html"]
        if 'src="assets/js/plugin-loader.js"' not in html:
            raise ValueError("public menu script missing")
        script = fetch(SCRIPT, accepted_types=("javascript",))
        if not script.get("ok") or script.get("url") != SCRIPT:
            raise ValueError("public menu script unavailable")
        rows = read_products(SITE, *storefront_settings(html, script["html"]))
        offers = extract(rows)
        if not offers:
            raise ValueError("no eligible Rice menu offers with package evidence")
        return [dict(report, connection="reachable", http_status=200, count=len(offers))], offers
    except (OSError, ValueError, TypeError) as error:
        return [dict(report, error=type(error).__name__, http_status=getattr(error, "code", None))], []
