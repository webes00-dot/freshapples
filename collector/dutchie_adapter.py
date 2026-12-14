"""Read public, recreational Dutchie product listings for configured stores."""

import hashlib
import json
import re
import urllib.parse
import urllib.request

from package_weights import label_grams

QUERY_HASH = "57f2b7b821bc592a91f174c608eb628e99c1918a3602cb673589c884b5adc9b8"
CATEGORIES = {
    "Flower": ("flower", "Flower"),
    "Pre-Rolls": ("pre-rolls", "Preroll"),
    "Vaporizers": ("vaporizers", "Vape"),
    "Concentrate": ("concentrates", "Concentrates"),
    "Concentrates": ("concentrates", "Concentrates"),
}


def scan_menu(url, settings, retailer, license_id, checked_at):
    menu = urllib.parse.urlsplit(url)
    store_id = settings.get("store_id", "")
    listing_url = settings.get("listing_url")
    standalone = re.fullmatch(r"/stores/[\w-]+/?", menu.path)
    embedded = menu.hostname in {"dutchie.com", "www.dutchie.com"} and (
        menu.path.rstrip("/") == f"/embedded-menu/{store_id}"
        or re.fullmatch(r"/dispensary/[\w-]+/?", menu.path)
    )
    if (menu.scheme != "https" or not menu.hostname or menu.username
            or not (standalone or (embedded and listing_url))
            or not re.fullmatch(r"[a-f0-9]{24}", store_id)):
        return [{"retailer": retailer, "license": license_id, "url": url,
                 "checked_at": checked_at, "extraction": "dutchie_menu",
                 "connection": "failed", "count": 0, "error": "invalid_configuration"}], []
    base = f"{menu.scheme}://{menu.netloc}{menu.path.rstrip('/')}"
    endpoint = f"{menu.scheme}://{menu.netloc}/api-0/graphql"
    product_base = base if standalone else None
    embed_url = f"{menu.scheme}://{menu.netloc}/embedded-menu/{store_id}"
    statuses, offers = [], []
    for dutchie_type in settings.get("categories", []):
        if dutchie_type not in CATEGORIES:
            continue
        slug, category = CATEGORIES[dutchie_type]
        referer = f"{base}/products/{slug}" if standalone else embed_url
        status = {"retailer": retailer, "license": license_id, "url": referer,
                  "checked_at": checked_at, "extraction": "dutchie_menu",
                  "category": category, "connection": "failed", "count": 0}
        batch = []
        try:
            page = 0
            while True:
                result = fetch_page(endpoint, referer, store_id, dutchie_type, page)
                batch.extend(product_offers(result["products"], product_base, store_id, dutchie_type,
                                            retailer, license_id, category, checked_at, listing_url))
                page += 1
                if page >= result["queryInfo"]["totalPages"]:
                    break
                if page >= 100:
                    raise ValueError("invalid_dutchie_page_count")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            status["error"] = type(exc).__name__
            if hasattr(exc, "code"):
                status["http_status"] = exc.code
        else:
            status.update(connection="reachable", http_status=200, count=len(batch))
            offers.extend(batch)
        statuses.append(status)
    return statuses, offers


def fetch_page(endpoint, referer, store_id, category, page):
    variables = {
        "includeEnterpriseSpecials": False,
        "productsFilter": {
            "productIds": [], "dispensaryId": store_id, "pricingType": "rec",
            "strainTypes": [], "subcategories": [], "Status": "Active", "types": [category],
            "useCache": False, "isDefaultSort": True, "sortDirection": 1,
            "bypassOnlineThresholds": False, "ignoreQuantityThresholds": False,
            "isKioskMenu": False, "removeProductsBelowOptionThresholds": True,
            "channel": "WEB", "platformType": "ONLINE_MENU", "preOrderType": None,
        },
        "page": page, "perPage": 100,
    }
    query = urllib.parse.urlencode({
        "operationName": "FilteredProducts",
        "variables": json.dumps(variables, separators=(",", ":")),
        "extensions": json.dumps({"persistedQuery": {"version": 1, "sha256Hash": QUERY_HASH}},
                                 separators=(",", ":")),
    })
    request = urllib.request.Request(f"{endpoint}?{query}", headers={
        "Accept": "application/json", "Referer": referer,
        "X-Apollo-Operation-Name": "FilteredProducts",
        "User-Agent": "MNtrees-menu-research/0.1",
    })
    with urllib.request.urlopen(request, timeout=15) as response:
        if response.geturl() != request.full_url:
            raise ValueError("unexpected_dutchie_redirect")
        body = response.read(4_000_001)
        if len(body) > 4_000_000:
            raise ValueError("dutchie_response_too_large")
        payload = json.loads(body)
    if payload.get("errors"):
        raise ValueError("dutchie_query_error")
    return payload["data"]["filteredProducts"]


def product_offers(products, base, store_id, dutchie_type, retailer, license_id, category, checked_at,
                   listing_url=None):
    for product in products:
        name, slug, source = (product.get(field) for field in ("Name", "cName", "_id"))
        if (product.get("DispensaryID") != store_id or product.get("type") != dutchie_type
                or product.get("Status") != "Active" or product.get("medicalOnly")
                or product.get("comingSoon") or product.get("isBelowThreshold")
                or not name or not slug or not source or not re.fullmatch(r"[\w-]+", slug)):
            continue
        title = re.sub(r"^\d{2}[A-Z]\s+-\s+", "", name)
        options, prices = product.get("Options") or [], product.get("recPrices") or []
        if len(options) != len(prices):
            continue
        for label, price in zip(options, prices):
            grams = label_grams(label)
            if not grams or type(price) not in (int, float) or not 0 < price < 10000:
                continue
            source_id = f"{source}:{label}"
            identity = f"{license_id}|{source_id}"
            brand = product.get("brandName") or ""
            product_url = f"{base}/product/{slug}" if base else None
            yield {
                "id": hashlib.sha256(identity.encode()).hexdigest()[:20],
                "retailer": retailer, "store_id": license_id, "source_id": source_id,
                "product_name": title, "brand": brand, "observed_brand": brand, "strain": "",
                "category": category, "package_g": grams, "price": price,
                "url": listing_url or product_url, "checked_at": checked_at,
                "source_method": "dutchie_menu", "weight_status": "advertised_variant",
                "stock_status": "not_verified",
                "raw_source": {"title": title, "observed_title": name,
                               "weight_label": label, "observed_price": price,
                               "variant_id": source_id, "product_url": product_url},
            }


def discover_store(url, html):
    """Bind a standalone Dutchie page to its own Minnesota outlet."""
    menu = urllib.parse.urlsplit(url)
    path = re.fullmatch(r"(/stores/([\w-]+))(?:/products(?:/[\w-]+)?)?/?", menu.path)
    if menu.scheme != "https" or not path or "assets2.dutchie.com/" not in html:
        return
    state = re.search(r'<script\b[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not state:
        return
    try:
        data = json.loads(state[1])
        if data["query"]["cName"] != path[2]:
            return
        records = data["props"]["pageProps"]["initialApolloState"]
        ids = [row["id"] for key, row in records.items()
               if key.startswith("Dispensaries:") and isinstance(row, dict)
               and row.get("cName") == path[2] and key == "Dispensaries:" + row["id"]
               and re.fullmatch("[a-f0-9]{24}", row["id"])
               and re.search(r"\bMN\s+\d{5}\b", row.get("address") or "")]
    except (ValueError, KeyError, TypeError, AttributeError):
        return
    if len(ids) == 1:
        return (menu._replace(path=path[1], query="", fragment="").geturl(),
                {"store_id": ids[0], "categories": ["Flower", "Pre-Rolls", "Vaporizers", "Concentrate"]})


def embedded_menu(html, listing):
    """Use only an unambiguous Dutchie menu included by the store."""
    if not listing.startswith("https://") or urllib.parse.urlsplit(listing).hostname in {"dutchie.com", "www.dutchie.com"}:
        return
    ids = set(re.findall(r'https://dutchie\.com/api/v2/embedded-menu/([a-f0-9]{24})\.js\b', html))
    if len(ids) == 1:
        store = ids.pop()
        return f"https://dutchie.com/embedded-menu/{store}", {
            "store_id": store, "listing_url": listing,
            "categories": ["Flower", "Pre-Rolls", "Vaporizers", "Concentrate"]}
