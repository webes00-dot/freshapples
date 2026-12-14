"""Read paginated, public WM Store menu data. Check host, license and menu on every page."""
import json
import re
import time
from urllib.parse import parse_qs

from package_weights import MASS, label_grams, plausible_price

CATEGORIES = {"flower":"Flower", "vape-pens":"Vape", "pre-roll":"Preroll",
              "infused-pre-roll":"Infused Preroll", "concentrates":"Concentrates"}
SKIP = re.compile(r"\b(?:batter(?:y|ies)|charger|vaporizer|empty cones|blunt cones|accessories|gummies|edibles?|beverages?|tincture|sold out)\b", re.I)
SIZE = re.compile(r"(?<![\w./])" + MASS, re.I)
PACK = re.compile(r"\b(\d+)\s*[- ]?(?:pk|pack|ct)\b", re.I)


def page_data(html, host, license_id, page):
    match = re.search(r'<script\b[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not match:
        raise ValueError("missing menu data")
    props = json.loads(match[1])["props"]
    info = props["storeInitialState"]["listing"]
    listing = info["listing"]
    if (info["listingSubDomain"]["subdomain"] + ".wm.store" != host
            or listing["state"] != "Minnesota" or not listing.get("license_number")
            or listing["license_number"].removesuffix("-AUR") != license_id.removesuffix("-AUR")):
        raise ValueError("store mismatch")
    query, = [q for q in props["dehydratedState"]["queries"] if q["queryKey"][:1] == ["listingMenu"]]
    args = parse_qs(query["queryKey"][1])
    size = int(args["page_size"][0])
    data = query["state"]["data"]
    total = data["meta"]["totalMenuItems"]
    if (args["page"] != [str(page)] or not 0 < size <= 200 or not isinstance(total, int)
            or total < 0 or not isinstance(data["data"], list) or len(data["data"]) > size):
        raise ValueError("unexpected pagination")
    return listing["menu_id"], total, size, data["data"]


def variants(row, category, title):
    prices = row.get("prices") or {}
    weights = {label_grams(m[0]) for m in SIZE.finditer(title)}
    packs = {int(n) for n in PACK.findall(title)}
    if len(weights) > 1 or len(packs) > 1:
        return
    grams = next(iter(weights), None)
    if grams and packs and "Preroll" in category:
        grams = round(grams * next(iter(packs)), 5)
        if grams == 0.99 and packs == {3}:
            grams = 1
    for unit in ("gram", "ounce", "unit"):
        entries = prices.get(unit) or []
        for v in entries if isinstance(entries, list) else [entries]:
            price = v.get("price")
            if type(price) not in (int, float):
                continue
            size = label_grams(v.get("label"))
            mg = v.get("complianceNetMg")
            if not size and type(mg) in (int, float) and mg > 0:
                size = mg / 1000
            if size and grams and abs(size - grams) > 0.025:
                continue
            size = size or (grams if unit == "unit" else None)
            if plausible_price(category, size, price):
                yield size, price


def parse_product(row, menu_id, url):
    edge = row.get("edgeCategory") or {}
    root = (edge.get("ancestors") or [edge])[0]
    category = CATEGORIES.get(root.get("slug"))
    name = (row.get("name") or "").strip()
    if (not category or not name or SKIP.search(name) or row.get("menuId") != menu_id
            or not row.get("id") or row.get("licenseType") != "recreational"
            or row.get("isOnlineOrderable") is not True or row.get("priceVisibility") != "visible"):
        return
    brand = (row.get("brandEndorsement") or {}).get("brandName") or ""
    fields = [x.strip() for x in re.split(r"\||\s+-\s+", name)]
    if not brand:
        brand = next((x for x in fields if x.casefold().rstrip(".") in {
            "rcwm co", "dizgo", "unbound", "avio", "erba", "you betcha", "marawanna",
            "greenbox cannabis", "grasslandz", "northpark", "trailhead cannabis co", "campfire", "flor", "minnie's"}), "")
    if not brand and name.casefold().startswith("cannexa-"):
        brand = "Cannexa"
    if brand.casefold().rstrip(".") == "rcwm co":
        brand = "Redwood County Weed Management"
    tags = {t["name"] for t in row.get("tags") or [] if (t.get("source") or {}).get("domain") == "STRAIN" and t.get("name")}
    strain = next(iter(tags)) if len(tags) == 1 else ""
    if not strain and brand and len(fields) > 1 and fields[0].casefold() != brand.casefold():
        strain = fields[0]
    for grams, price in variants(row, category, name):
        key = f"wm:{menu_id}:{row['id']}:{grams:g}"
        title = name
        if "Preroll" in category and PACK.search(name) and SIZE.search(name):
            title = SIZE.sub("", PACK.sub("", name)).replace("each", "")
            title = re.sub(r"\bea\b", "", title).strip(" |") + f" | {grams:g}g total"
        yield dict(source_id=key, url=url, product_name=title, observed_product_name=name,
                   brand=brand, observed_brand=brand, strain=strain, package_g=grams, price=price,
                   source_method="retail_menu_row", stock_status="listed", weight_status="advertised_variant",
                   category=category, raw_source=dict(title=title, observed_title=name, variant_id=key,
                                                     weight_label=f"{grams:g}g", observed_price=price))


def scan(host, status, fetch, delay, menu_license=None):
    statuses, offers, seen = [], [], set()
    expected = None
    for page in range(1, 101):
        if page > 1:
            time.sleep(max(1, delay))
        url = f"https://{host}/?page={page}"
        result = fetch(url, timeout=20)
        report = dict(status, url=url, connection="failed", http_status=result.get("status"),
                      extraction="wm_store", count=0)
        statuses.append(report)
        if not result["ok"] or result["url"] != url:
            report["error"] = result.get("error", "unexpected_redirect")
            break
        try:
            menu_id, total, size, items = page_data(result["html"], host, menu_license or status["license"], page)
            if expected is None:
                expected = (menu_id, total, size)
            if expected != (menu_id, total, size) or (total and not items):
                raise ValueError("inconsistent menu")
            batch = {}
            for row in items:
                for item in parse_product(row, menu_id, url):
                    if item["source_id"] not in seen:
                        batch[item["source_id"]] = item
            seen.update(batch)
            offers.extend(batch.values())
            report.update(count=len(batch), connection="reachable", rows_read=len(items), menu_total=total)
            if page * size >= total:
                break
        except (ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
            report["error"] = "invalid_wm_page_" + type(exc).__name__
            break
    else:
        report["error"] = "page_limit"
    if expected and sum(s.get("rows_read", 0) for s in statuses) < expected[1]:
        statuses[-1].setdefault("error", "incomplete_wm_inventory")
    return statuses, offers
