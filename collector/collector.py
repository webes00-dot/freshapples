#!/usr/bin/env python3
"""MNtrees read-only public menu scanner. Never publishes partial scan output."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
import datetime as dt
import hashlib
import ipaddress
import json
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from tymber_adapter import extract_cards
from tymber_storefront import category_pages as tymber_category_pages, extract_cards as extract_tymber_category
import carrot_store
import green_duck_menu
import grass_hero_menu
import green_genie_menu
import menu_mirrors
import location_menus
import wildflower_north_loop
import mary_janes_menu
import cheeky
from wm_store import scan as scan_wm_store
from brand_aliases import canonical_brand
from priority_menu_identity import enrich as enrich_priority_menu_identity
from flowhub_adapter import extract_cards as extract_flowhub_cards
from retail_menu_adapter import BLAINE, BLAINE_CATEGORIES, blaine_cards, extract_cards as extract_retail_menu_cards
from sweede_adapter import PLATFORM_STATE as SWEEDE_PLATFORM_STATE, extract_cards as extract_sweede_cards
from scan_coverage import audit, previous_stores, summarize
from storefronts import green_goods, five_d, FIVE_D, TYPES
from legacy_menu_adapter import extract_cards as extract_legacy_cards
from sweed_adapter import (
    PLATFORM_ASSET as SWEED_PLATFORM_ASSET, category_pages as sweed_category_pages, extract_cards as extract_sweed_cards,
)
from leafly_adapter import scan_menu as scan_leafly_menu
from dutchie_adapter import embedded_menu, discover_store, scan_menu as scan_dutchie_menu
from track_menu_misses import menu_page
from retailer_closures import is_closed_retailer

ROOT = Path(__file__).resolve().parent
UTC = dt.timezone.utc
MENU_CARD_ADAPTERS = {
    "shop.mnthc.co": ("tymber_html_card", extract_cards),
    "legacycannabismn.com": ("legacy_html_card", extract_legacy_cards),
}

def now():
    return dt.datetime.now(UTC).isoformat(timespec="seconds")

def rows(filename):
    path = ROOT / "config" / filename
    if path.exists():
        with path.open(newline="", encoding="utf-8-sig") as handle:
            return list(csv.DictReader(handle))
    if filename == "menu_targets.csv":
        # Reuse the existing published target list; do not require a second CSV.
        source = ROOT.parent / "data" / "retailer_menu_scan_targets.json"
        targets = json.loads(source.read_text(encoding="utf-8"))
        return [{"retailer": t["name"], "license": t["id"],
                 "verified_direct_menu_url": t["url"],
                 **({"menu_license": t["menu_license"]} if t.get("menu_license") else {})} for t in targets]
    if filename in ("menu_categories.csv", "naming_corrections.csv"):
        return []
    raise FileNotFoundError(path)

def valid_public_url(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        return False
    name = parsed.hostname.lower().rstrip(".")
    if name in ("localhost",) or name.endswith((".local", ".internal")):
        return False
    try:
        return ipaddress.ip_address(name).is_global
    except ValueError:
        return True

def fetch(url, timeout=12, accepted_types=("text/html","json")):
    if not valid_public_url(url):
        return {"ok": False, "error": "invalid_url"}
    try:
        request = urllib.request.Request(
            url, headers={"User-Agent": "MNtrees-menu-research/0.1", "Accept": "text/html,application/ld+json"}
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            final_url = response.geturl()
            if not valid_public_url(final_url):
                return {"ok": False, "error": "invalid_redirect"}
            content_type = response.headers.get("Content-Type", "")
            if not any(kind in content_type for kind in accepted_types) and not (url == green_duck_menu.SITEMAP and "xml" in content_type):
                return {"ok": False, "error": "unsupported_content_type", "status": response.status}
            limit = 6_000_000 if final_url.startswith("https://visitgreengoods.com/shop-minnesota/store/") else 2_000_000
            payload = response.read(limit + 1)
            if len(payload) > limit:
                return {"ok": False, "error": "page_too_large", "status": response.status}
            return {"ok": True, "status": response.status, "url": final_url,
                    "html": payload.decode("utf-8", errors="replace")}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": "http_error", "status": exc.code}
    except Exception as exc:
        return {"ok": False, "error": type(exc).__name__}

def jsonld_products(html):
    pattern = r"<script\b[^>]*type\s*=\s*['\"]application/ld\+json['\"][^>]*>(.*?)</script\s*>"
    for block in re.findall(pattern, html, flags=re.IGNORECASE | re.DOTALL):
        try:
            tree = json.loads(block)
        except ValueError:
            continue
        queue = [tree]
        while queue:
            node = queue.pop()
            if isinstance(node, list):
                queue.extend(node)
            elif isinstance(node, dict):
                if "@graph" in node:
                    queue.append(node["@graph"])
                kind = node.get("@type", [])
                kinds = [kind] if isinstance(kind, str) else kind if isinstance(kind, list) else []
                if any(str(item).lower().split("/")[-1] == "product" for item in kinds):
                    yield node

def extract_product(product, retailer, page_url, checked_at, store_id=''):
    name = str(product.get("name") or "").strip()
    offer = product.get("offers")
    if isinstance(offer, list):
        offer = next((x for x in offer if isinstance(x, dict) and x.get("price") is not None), None)
    if not name or not isinstance(offer, dict):
        return None
    try:
        price = float(str(offer.get("price", "")).replace("$", "").replace(",", ""))
    except (ValueError, TypeError):
        return None
    if not (0 < price < 10000) or offer.get("priceCurrency", "USD") != "USD":
        return None
    url = urllib.parse.urljoin(page_url, product.get("url") or offer.get("url") or page_url)
    if not valid_public_url(url):
        return None
    brand = product.get("brand") or ""
    if isinstance(brand, dict):
        brand = brand.get("name") or ""
    properties = product.get("additionalProperty") or []
    if isinstance(properties, dict):
        properties = [properties]
    strain_fields = {str(item.get("value")).strip() for item in properties
                     if isinstance(item, dict) and str(item.get("name", "")).casefold() in ("strain", "cultivar")
                     and isinstance(item.get("value"), str) and item["value"].strip()}
    source_id = str(product.get("sku") or product.get("productID") or "").strip()
    identity = f"{store_id or retailer}|{source_id or url}|{name}"
    return {"id": hashlib.sha256(identity.encode()).hexdigest()[:20], "retailer": retailer, "store_id": store_id,
            "product_name": name, "strain": "", "brand": str(brand), "category": "",
            "observed_brand": str(brand),
            "observed_strain": strain_fields.pop() if len(strain_fields) == 1 else "",
            "package_g": None, "price": round(price, 2), "url": url,
            "source_id": source_id, "checked_at": checked_at,
            "raw_source": {"title": name, "description": str(product.get("description") or "")[:700],
                           "weight_label": product.get("weight") if isinstance(product.get("weight"), str) else None,
                           "price_text": str(offer.get("price", "")), "variant_id": source_id},
            "weight_status": "unverified", "stock_status": "not_verified", "source_method": "jsonld"}

def apply_corrections(products):
    corrections = {}
    for row in rows("naming_corrections.csv"):
        if (row.get("Decision") or "").strip().lower() == "approved":
            key = ((row.get("Retailer") or "").strip().casefold(), (row.get("Source ID") or "").strip())
            if key[1]:
                corrections[key] = row
    products = [enrich_priority_menu_identity(product) for product in products]
    for product in products:
        product["brand"] = canonical_brand(product.get("brand"))
        match = corrections.get((product["retailer"].casefold(), product["source_id"]))
        if match:
            for source, target in (("Correct brand", "brand"), ("Correct strain", "strain")):
                if (match.get(source) or "").strip():
                    product[target] = canonical_brand(match[source]) if target == "brand" else match[source].strip()
            try:
                grams = float(match.get("Total grams") or "")
                if grams > 0:
                    product["package_g"] = grams
                    product["weight_status"] = "source_id_correction"
            except ValueError:
                pass
    return products

def consolidate(products):
    # Retailer prices and product formats must never be merged across locations.
    seen, conflicts = {}, []
    for product in products:
        identity = (product.get("store_id") or product["retailer"].casefold(), product["source_id"] or product["url"], product["product_name"])
        prior = seen.get(identity)
        if prior is None:
            seen[identity] = product
        elif prior["price"] != product["price"]:
            conflicts.append({"identity": identity, "old": prior, "new": product})
    return list(seen.values()), conflicts

def supplemental_category_urls(license_id, primary_url, category_rows):
    """Extra category pages for the same licensed store; no duplicate store identities."""
    found = []
    seen = {primary_url.rstrip("/")}
    for row in category_rows:
        if row.get("license") != license_id:
            continue
        url = (row.get("url") or "").strip()
        if url and url.rstrip("/") not in seen and valid_public_url(url):
            found.append((row.get("category") or "Unknown", url))
            seen.add(url.rstrip("/"))
    return found

FLOWHUB_CATEGORIES = {"flower", "preroll", "pre-roll", "pre-rolls",
                      "infused-preroll", "vapes", "vapes-carts",
                      "vapes-carts-&-disposables", "concentrates"}


def flowhub_page(hostname, html):
    return hostname.endswith(".dispensary.shop") or "flowhub-product-card-link" in html


def flowhub_category_pages(html,base_url,limit=7):
    """Only follow first-party cannabis-category URLs already linked by store."""
    base=urllib.parse.urlsplit(base_url)
    menu_type = base.path.strip("/").split("/", 1)[0]
    found = {}
    for href in re.findall(r'<a\b[^>]*\bhref=["\']([^"\']+)["\']',html,re.I):
        dest=urllib.parse.urljoin(base_url,href)
        parsed=urllib.parse.urlsplit(dest)
        if parsed.scheme!="https" or parsed.hostname!=base.hostname:
            continue
        parts=parsed.path.lower().strip("/").split("/")
        if (len(parts) != 4 or parts[0] != (menu_type if menu_type in ("rec","med") else "rec")
                or urllib.parse.unquote(parts[1]) not in FLOWHUB_CATEGORIES or parts[2] not in ("nb", "c")):
            continue
        url=urllib.parse.urlunsplit((parsed.scheme,parsed.netloc,parsed.path,"",""))
        if url.rstrip("/") != base_url.rstrip("/") and (parts[1] not in found or parts[2] == "nb"):
            found[parts[1]] = url
    return list(found.values())[:limit]

def menu_offers(offers, target, checked_at):
    for offer in offers:
        source_id = offer.get("source_id", "")
        reference = source_id or f'{offer["url"]}|{offer["product_name"]}'
        identity = f'{target["license"]}|{reference}'
        yield {
            **offer, "retailer": target["retailer"], "store_id": target["license"],
            "source_id": source_id, "checked_at": checked_at,
            "id": hashlib.sha256(identity.encode()).hexdigest()[:20],
        }


def linked_flowhub(html, license_id):
    hosts = set(re.findall(
        r"""<a\b[^>]*\bhref=["']https://([a-z0-9-]+\.dispensary\.shop)(?:/rec/menu)?/?(?:\?[^"']*)?["']""",
        html, re.I))
    # Black Bear links two locations in its shared navigation.
    if license_id == "DIS-L25-000016-03-AUR":
        hosts &= {"blackbearowatonna.dispensary.shop"}
    if len(hosts) == 1:
        return "https://" + hosts.pop() + "/rec/menu"


LINKED_MENUS = {
    ("MICRO-L25-001072-02-AUR", "https://duluthcannabiscompany.com"): "https://duluthcannabiscompany.com/duluth",
    ("MICRO-L24-000066-02-AUR", "https://www.stpaulcannabis.com"): "https://order.stpaulcannabis.com/rec/menu",
    ("MICRO-L25-001117-01-AUR", "https://shop.thewinonadispensary.com"): "https://shop.thewinonadispensary.com/menu/",
    ("MICRO-L25-001038-01-AUR", "https://lowcanco.com"): "https://shop.lowcanco.com/shop",
    ("DIS-L25-000106-02-AUR", "https://farmerscannabisco.com"): "https://shop.farmerscannabisco.com/menu/",
}


def scan_target(target, extra_categories, checked_at, delay):
    statuses, extracted = [], []
    url = (target.get("verified_direct_menu_url") or target.get("menu_or_site_url") or "").strip()
    url = LINKED_MENUS.get((target["license"], url.rstrip("/")), url)
    status = {"retailer": target["retailer"], "license": target["license"],
              "url": url, "checked_at": checked_at, "connection": "not_tested",
              "extraction": "not_tested", "count": 0}
    if url.rstrip("/") == "https://duluthcannabiscompany.com/duluth" and target["license"] == "MICRO-L25-001072-02-AUR":
        seen = set()
        for slug in ("flower", "pre-roll", "vape"):
            link = url.rstrip("/") + "/categories/" + slug
            page = fetch(link, timeout=25)
            valid = page["ok"] and page["url"].rstrip("/") == link
            cards = extract_legacy_cards(page["html"], link) if valid else []
            rows = [dict(card, source_method="legacy_html_card", stock_status="not_verified",
                         weight_status="title_explicit", observed_brand=card["brand"], observed_strain=card["strain"])
                    for card in cards if card["url"] not in seen]
            seen.update(row["url"] for row in rows)
            extracted.extend(menu_offers(rows, target, checked_at))
            statuses.append(dict(status, url=link, count=len(rows), extraction="legacy_html_card",
                                 connection="reachable" if valid else "failed", http_status=page.get("status")))
        return statuses, extracted
    if target["license"] == wildflower_north_loop.LICENSE:
        reports, items = wildflower_north_loop.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] in location_menus.MENUS:
        reports, items = location_menus.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] in menu_mirrors.STORES:
        reports, items = menu_mirrors.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] == grass_hero_menu.LICENSE and url.split("#",1)[0].rstrip("/") == grass_hero_menu.SITE.rstrip("/"):
        reports, items = grass_hero_menu.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] == green_genie_menu.LICENSE and url.rstrip("/") == green_genie_menu.SITE:
        reports, items = green_genie_menu.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] == green_duck_menu.LICENSE and url.rstrip("/") == green_duck_menu.ORIGIN:
        reports, items = green_duck_menu.scan(status, fetch, jsonld_products)
        return reports, list(menu_offers(items, target, checked_at))
    if target["license"] == mary_janes_menu.LICENSE and url.split("#", 1)[0].rstrip("/") == mary_janes_menu.SITE.rstrip("/"):
        reports, items = mary_janes_menu.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    if url.rstrip("/") == cheeky.URL and target["license"] == "MICRO-L25-000908-01-AUR":
        reports, items = cheeky.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    carrot = carrot_store.LOCATIONS.get(target["license"])
    if url.rstrip("/") in carrot_store.STORES or (carrot and url.rstrip("/") == carrot["start"]):
        reports, items = carrot_store.scan(status, fetch)
        return reports, list(menu_offers(items, target, checked_at))
    wm = re.fullmatch(r"https://([a-z0-9-]+\.wm\.store)/(?:discover/?)?", url.rstrip("/") + "/")
    if wm:
        reports, items = scan_wm_store(wm[1], status, fetch, delay, target.get("menu_license"))
        return reports, list(menu_offers(items, target, checked_at))
    if url.rstrip("/") in {BLAINE, *(f"{BLAINE}/{slug}" for slug in BLAINE_CATEGORIES)}:
        for slug in BLAINE_CATEGORIES:
            page_url = f"{BLAINE}/{slug}"
            page = fetch(page_url)
            valid = page["ok"] and page["url"].rstrip("/") == page_url
            cards = blaine_cards(page["html"], slug) if valid else []
            extracted.extend(menu_offers(cards, target, checked_at))
            statuses.append(dict(status, url=page_url, count=len(cards), extraction="retail_menu_row",
                                 connection="reachable" if valid else "failed", http_status=page.get("status")))
        return statuses, extracted
    if settings := target.get("dutchie_menu"):
        return scan_dutchie_menu(url, settings, target["retailer"], target["license"], checked_at)
    if re.fullmatch(r"https://www\.leafly\.com/dispensary-info/[\w-]+/?", url):
        offers, pages = scan_leafly_menu(url, target["retailer"], target["license"], checked_at, fetch)
        status.update(connection="reachable" if any(p.get("http_status") == 200 for p in pages) else "failed",
                      extraction="leafly_menu_card", count=len(offers), leafly_pages=pages)
        return [status], offers
    if not url:
        status["connection"] = "no_url"
    else:
        result = fetch(url)
        if target["license"] == "DIS-L25-000106-02-AUR" and result.get("error") == "TimeoutError":
            result = fetch(url, timeout=24)
        status["connection"] = "reachable" if result["ok"] else "failed"
        status["http_status"] = result.get("status")
        if result["ok"]:
            if url.startswith(FIVE_D) and result["url"].rstrip("/") == url.rstrip("/"):
                for slug in TYPES:
                    link = FIVE_D + slug
                    if link != url and f'href="/shop/{slug}"' not in result["html"]:
                        continue
                    page = result if link == url else fetch(link)
                    valid = page["ok"] and page["url"].rstrip("/") == link
                    cards = five_d(page["html"], slug) if valid else []
                    extracted.extend(menu_offers(cards, target, checked_at))
                    statuses.append(dict(status, url=link, count=len(cards), extraction="retail_menu_row",
                                         connection="reachable" if valid else "failed", http_status=page.get("status")))
                return statuses, extracted
            store = discover_store(result["url"], result["html"])
            original, final = map(urllib.parse.urlsplit, (url, result["url"]))
            if (store and original.path.rstrip("/") == final.path.rstrip("/")
                    and original.hostname == final.hostname):
                return scan_dutchie_menu(*store, target["retailer"], target["license"], checked_at)
            batch = [item for node in jsonld_products(result["html"])
                     if (item := extract_product(node, target["retailer"], result["url"], checked_at, target["license"]))]
            # Tymber menu product cards expose linked products and visible prices,
            # but usually not Product JSON-LD. Keep offers store-specific.
            hostname = urllib.parse.urlsplit(result["url"]).hostname or ""
            menu_card_adapter = MENU_CARD_ADAPTERS.get(hostname)
            if "shop.vfitechnology.com/" in result["html"] and original.hostname == final.hostname:
                menu_card_adapter = ("legacy_html_card", extract_legacy_cards)
            if hostname == "visitgreengoods.com" and result["url"].rstrip("/") == url.rstrip("/"):
                batch.extend(menu_offers(green_goods(result["html"], url), target, checked_at))
            if SWEED_PLATFORM_ASSET in result["html"]:
                menu_card_adapter = ("sweed_html_card", extract_sweed_cards)
            if menu_card_adapter:
                source_method, adapter = menu_card_adapter
                for offer in adapter(result["html"], result["url"]):
                    item = {
                        **offer, "retailer": target["retailer"],
                        "store_id": target["license"], "source_id": "",
                        "observed_brand": offer["brand"], "observed_strain": offer["strain"],
                        "checked_at": checked_at, "source_method": source_method,
                        "stock_status": "not_verified", "weight_status": "title_explicit",
                    }
                    identity = f'{item["store_id"]}|{item["url"]}|{item["product_name"]}'
                    item["id"] = hashlib.sha256(identity.encode()).hexdigest()[:20]
                    batch.append(item)
            is_flowhub = flowhub_page(hostname, result["html"])
            if not batch and not is_flowhub and not target.get("followed_menu"):
                if original.hostname == final.hostname and original.path == final.path and final.path in ("", "/"):
                    paths = set(re.findall(r'<a\b[^>]*\bhref=["\x27](/stores/[\w-]+)/?["\x27]', result["html"], re.I))
                    if len(paths) == 1:
                        link = urllib.parse.urljoin(result["url"], paths.pop())
                        page = fetch(link)
                        if page["ok"] and page["url"].rstrip("/") == link:
                            if outlet := discover_store(link, page["html"]):
                                return scan_dutchie_menu(*outlet, target["retailer"], target["license"], checked_at)
                if original.hostname == final.hostname and original.path.rstrip("/") == final.path.rstrip("/"):
                    embed = embedded_menu(result["html"], url)
                    if embed:
                        return scan_dutchie_menu(*embed, target["retailer"], target["license"], checked_at)
                linked = linked_flowhub(result["html"], target["license"])
                if linked:
                    return scan_target(dict(target, verified_direct_menu_url=linked, followed_menu=True),
                                       extra_categories, checked_at, delay)
            if is_flowhub:
                batch.extend(menu_offers(extract_flowhub_cards(result["html"], result["url"]), target, checked_at))
            elif SWEEDE_PLATFORM_STATE in result["html"]:
                batch.extend(menu_offers(extract_sweede_cards(result["html"], result["url"]), target, checked_at))
            elif 'class="prow"' in result["html"]:
                batch.extend(menu_offers(extract_retail_menu_cards(result["html"], result["url"]), target, checked_at))
            status["menu_pages"] = []
            if primary_page := menu_page(url, result, batch):
                status["menu_pages"].append(primary_page)
            if is_flowhub:
                category_pages=flowhub_category_pages(result["html"],result["url"])
                status["flowhub_category_pages"]=len(category_pages)
                status["flowhub_category_results"]=[]
                for category_url in category_pages:
                    time.sleep(0.25)
                    category_page=fetch(category_url,timeout=9)
                    category_rows=[]
                    if category_page.get("ok") and (urllib.parse.urlsplit(category_page["url"]).hostname or "")==hostname:
                        category_rows = list(menu_offers(extract_flowhub_cards(category_page["html"], category_page["url"]),
                                                         target, checked_at))
                        batch.extend(category_rows)
                    if covered_page := menu_page(category_url, category_page, category_rows):
                        status["menu_pages"].append(covered_page)
                    status["flowhub_category_results"].append({
                        "url":category_url,"reachable":category_page.get("ok",False),
                        "offers":len(category_rows)
                    })
            tymber_pages = tymber_category_pages(result["html"], result["url"]) if not menu_card_adapter or hostname == "shop.mnthc.co" else []
            sweed_pages = sweed_category_pages(result["html"], result["url"]) if SWEED_PLATFORM_ASSET in result["html"] else []
            if tymber_pages or sweed_pages:
                status["native_category_results"] = []
                for category_url in tymber_pages or sweed_pages:
                    category_page = fetch(category_url, timeout=9)
                    rows, meta = [], {}
                    if category_page.get("ok") and urllib.parse.urlsplit(category_page["url"]).hostname == hostname:
                        if tymber_pages:
                            rows, meta = extract_tymber_category(category_page["html"], category_page["url"])
                        else:
                            rows = [{**offer, "source_method": "sweed_html_card",
                                     "observed_brand": offer["brand"], "weight_status": "advertised_card"}
                                    for offer in extract_sweed_cards(category_page["html"], category_page["url"])]
                    category_rows = list(menu_offers(rows, target, checked_at))
                    if tymber_pages and category_rows:
                        detailed = {r["url"].rstrip("/") for r in category_rows}
                        batch = [r for r in batch if r.get("source_method") != "tymber_html_card"
                                 or r["url"].rstrip("/") not in detailed]
                    batch.extend(category_rows)
                    if covered_page := menu_page(category_url, category_page, category_rows):
                        status["menu_pages"].append(covered_page)
                    status["native_category_results"].append({
                        "url": category_url, "reachable": category_page["ok"], "offers": len(category_rows),
                        "advertised_total": meta.get("total_count"),
                    })
            # Deduplicate repeated recommended/menu sections before staging.
            batch.sort(key=lambda item: bool(item.get("observed_product_name")))
            batch = list({(x.get("store_id"), x["source_id"] or (x["url"], x["product_name"])): x
                          for x in batch}.values())
            status["count"] = len(batch)
            status["html_bytes"] = len(result["html"].encode("utf-8"))
            status["visible_price_tokens"] = len(re.findall(r"\$\s*\d+(?:\.\d{2})?", result["html"]))
            # Diagnostic evidence for Flowhub: no full HTML is retained.
            # Count product hrefs and capture a handful of sanitized card
            # snippets so adapters can be fixed from reproducible evidence.
            if (urllib.parse.urlsplit(result["url"]).hostname or "").endswith(".dispensary.shop"):
                html_text = result["html"]
                path_hits = list(re.finditer(r"/(?:rec|med)/[^\\\"'<>\\s]{0,250}/pdp/[^\\\"'<>\\s]{0,250}", html_text, re.I))
                anchor_hits = list(re.finditer(r"<a\\b[^>]{0,1500}href=[\\\"']([^\\\"']+)[\\\"']", html_text, re.I))
                product_anchors = [m for m in anchor_hits if "/pdp/" in m.group(1)]
                status["flowhub_diagnostics"] = {
                    "pdp_path_hits": len(path_hits),
                    "path_context_samples": [re.sub(r"\\s+"," ",html_text[max(0,m.start()-500):min(len(html_text),m.end()+700)])[:1400] for m in path_hits[:3]],
                    "pdp_anchor_hits": len(product_anchors),
                    "all_anchor_hits": len(anchor_hits),
                    "samples": [
                        {
                            "href": m.group(1)[:280],
                            "html_structure": re.sub(r"\\s+", " ", html_text[max(0,m.start()-250):min(len(html_text),m.end()+1600)])[:1450],
                        }
                        for m in product_anchors[:3]
                    ],
                }

            status["script_data_markers"] = sorted(set(re.findall(r"<script[^>]*(?:id|type)=[\"\']([^\"\']+)", result["html"], flags=re.I)))[:20]
            # Preserve public-page structural evidence only; never store full HTML or visitor data.
            status["price_snippets"] = [re.sub(r"<[^>]+>", " ", result["html"][max(0,m.start()-120):m.end()+90]).strip()[:230] for m in list(re.finditer(r"\$\s*\d+(?:\.\d{2})?", result["html"]))[:3]]
            status["product_links_near_prices"] = []
            for match in list(re.finditer(r"\\$\\s*\\d+(?:\\.\\d{2})?", result["html"]))[:8]:
                near = result["html"][max(0, match.start()-2500):match.end()+150]
                anchor_matches = list(re.finditer(r'<a\\b[^>]*href=["\\\']([^"\\\']+)["\\\'][^>]*>(.*?)</a>', near, re.I | re.S))
                candidates = []
                for anchor in anchor_matches[-5:]:
                    label = re.sub(r'<[^>]+>', ' ', anchor.group(2))
                    label = re.sub(r'\\s+', ' ', label).strip()[:120]
                    if len(label) >= 6:
                        candidates.append({"text": label, "url": urllib.parse.urljoin(result["url"], anchor.group(1))})
                if candidates:
                    status["product_links_near_prices"].append({"price": match.group(), "anchors": candidates[-3:]})
            status["extraction"] = (
                batch[-1]["source_method"].removesuffix("_review_only") if batch
                else "adapter_needed_or_no_products"
            )
            extracted.extend(batch)
        else:
            status["error"] = result["error"]
    statuses.append(status)
    # Record reachability of category-specific menu pages for platforms
    # still awaiting a validated extraction adapter. Do not guess products.
    for category, category_url in supplemental_category_urls(target["license"], url, extra_categories):
        time.sleep(delay)
        category_result = fetch(category_url)
        statuses.append({
            "retailer": target["retailer"], "license": target["license"],
            "category": category, "url": category_url, "checked_at": checked_at,
            "connection": "reachable" if category_result["ok"] else "failed",
            "http_status": category_result.get("status"),
            "extraction": "adapter_needed_or_no_products" if category_result["ok"] else "not_tested",
            "count": 0, "error": category_result.get("error", ""),
            "note": "Category source monitored; not an inventory claim"
        })
    return statuses, extracted


def run_scan(limit=None, delay=1.5, include_license=None, workers=1, targets_path=None):
    targets = rows("menu_targets.csv")
    if targets_path and targets_path.exists():
        targets = json.loads(targets_path.read_text(encoding="utf-8"))
    targets = [target for target in targets if not is_closed_retailer(target["license"])]
    extra_categories = rows("menu_categories.csv")
    if limit is not None:
        chosen = targets[:limit]
        for wanted in (include_license or []):
            chosen.extend(row for row in targets if row["license"] == wanted and row not in chosen)
        targets = chosen
    checked_at = now()
    statuses, extracted = [], []

    def collect(item):
        index, target = item
        if index:
            time.sleep(delay)
        return scan_target(target, extra_categories, checked_at, delay)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for observations, offers in pool.map(collect, enumerate(targets)):
            statuses.extend(observations)
            extracted.extend(offers)
    products, conflicts = consolidate(apply_corrections(extracted))
    result = {"checked_at": checked_at, "targets_checked": len(targets), "limited": limit is not None, "statuses": statuses,
              "counts": {"extracted": len(extracted), "deduplicated": len(products), "conflicts": len(conflicts)},
              "conflicts": conflicts, "published": False,
              "reason": "read_only_staging; do not overwrite last known good product catalog"}
    prior = previous_stores() if targets_path and limit is None else set()
    result["coverage"] = audit(statuses, products, prior)
    summarize(result["coverage"])
    output = ROOT / "data"
    output.mkdir(exist_ok=True)
    (output / "latest_scan.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    (output / "candidate_products.json").write_text(json.dumps(products, indent=2) + "\n", encoding="utf-8")
    return result

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--delay", type=float, default=1.5)
    parser.add_argument("--include-license", type=str, action="append", default=[])
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--targets", type=Path)
    args = parser.parse_args()
    result = run_scan(args.limit, args.delay, args.include_license, args.workers, args.targets)
    print(json.dumps({"checked_at": result["checked_at"], "targets_checked": result["targets_checked"],
                      "counts": result["counts"], "published": result["published"]}, indent=2))
