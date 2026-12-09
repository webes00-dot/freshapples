"""Collect public Leafly menu cards for an explicitly configured storefront."""
import hashlib
import re
from html import unescape
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

HOSTS = {"www.leafly.com", "leafly.com"}
CATEGORIES = {"Flower": "Flower", "PreRoll": "Preroll",
              "Concentrate": "Concentrates", "Cartridge": "Vape"}
CARD = re.compile(r'<a\b[^>]*\bhref=["\']([^"\']+)["\'][^>]*>(.*?)</a\s*>', re.I | re.S)
PRICE = re.compile(r"\$\s*(\d+(?:,\d{3})*)(?:[.\s](\d{2})(?!\d))?")
SIZE = re.compile(r"(?<![\w.])((?:\d+\s*/\s*\d+|\d+(?:\.\d+)?|\.\d+)\s*(?:grams?|g|ounces?|oz))\b", re.I)
PRODUCT_RANGE = re.compile(r"Products\s+(\d+)\s*[-–]\s*(\d+)\s+of\s+(\d+)", re.I)
FORM = re.compile(r"^(?:(?:staff pick|featured|trending|new|indica|hybrid|sativa)\s+)*(?:flower|pre[- ]?roll|preroll|concentrate|cartridge)\s+", re.I)


def plain(html):
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", html)).split())


def price(match):
    return int(match[1].replace(",", "")) + int(match[2] or 0) / 100


def menu_cards(html, base):
    cards = {}
    prefix = urlsplit(base).path.rstrip("/") + "/p/"
    for href, body in CARD.findall(html):
        url = urljoin(base, unescape(href))
        link = urlsplit(url)
        if link.hostname not in HOSTS or not link.path.startswith(prefix):
            continue
        product_id = link.path.removeprefix(prefix).split("/", 1)[0]
        if not product_id.isdigit():
            continue
        label = plain(body)
        amount = PRICE.search(label)
        if not amount:
            continue
        identity = FORM.sub("", label[:amount.start()].strip())
        identity = re.split(r"\b(?:THC|CBD)(?=\s*[-\d])", identity, maxsplit=1, flags=re.I)[0].strip()
        title, _, brand = identity.rpartition(" by ")
        title = title.strip() or identity
        if not title or title.lower() == "add to cart":
            continue
        weights = {m[1] for m in SIZE.finditer(title)}
        weight = next(iter(weights)) if len(weights) == 1 else None
        variant = parse_qs(link.query).get("variant", [product_id])[0]
        cards.setdefault(product_id, (url, variant, title, brand.strip(), price(amount), weight))
    return cards


def detail_weight(html, advertised_price):
    text = plain(re.sub(r"<(?:script|style)\b[^>]*>.*?</(?:script|style)\s*>", " ", html, flags=re.I | re.S))
    section = re.search(r"\b(?:Choose your amount|Amount)\b(.*?)\bQuantity\b", text, re.I)
    if not section:
        return None
    weights = set()
    start = 0
    for weight in SIZE.finditer(section[1]):
        amounts = list(PRICE.finditer(section[1][start:weight.start()]))
        start = weight.end()
        if amounts and price(amounts[-1]) == advertised_price:
            weights.add(weight[1])
    if len(weights) == 1:
        return next(iter(weights))
    if not weights and any(price(m) == advertised_price for m in PRICE.finditer(section[1])):
        # An "each" selector can still describe an explicit pack in the item description.
        description = re.search(r"About this product(.*?)(?:You may also like|Shop by category|$)", text, re.I)
        if description:
            pack = re.search(r"\((\d+)\)\s*(\d*\.?\d+)\s*g\b.{0,50}\bper pack\b", description[1], re.I)
            if pack:
                return f"{int(pack[1]) * float(pack[2]):g} g"
            sizes = {match[1] for match in SIZE.finditer(description[1])}
            if len(sizes) == 1:
                return next(iter(sizes))
    return None


def scan_menu(base, retailer, store_id, checked_at, fetch):
    offers, pages = [], []
    menu = base.rstrip("/") + "/menu"
    for source_category, category in CATEGORIES.items():
        cards = {}
        expected, previous_end = None, 0
        for page_number in range(1, 21):
            params = {"product_category[]": source_category}
            if page_number > 1:
                params["page"] = page_number
            url = menu + "?" + urlencode(params)
            result = fetch(url)
            if not result["ok"]:
                pages.append({"category": category, "url": url, "http_status": result.get("status"),
                              "error": result["error"]})
                break
            if urlsplit(result["url"]).hostname not in HOSTS:
                pages.append({"category": category, "url": url, "error": "unexpected_redirect"})
                break
            html = result["html"]
            counted = PRODUCT_RANGE.search(plain(html))
            found = menu_cards(html, base)
            report = {"category": category, "url": url, "http_status": result["status"],
                      "products_on_page": len(found)}
            pages.append(report)
            if not counted:
                report["error"] = "missing_product_range"
                break
            start, end, total = map(int, counted.groups())
            report["advertised_total"] = total
            if (start != previous_end + 1 or end > total or
                    (expected is not None and total != expected) or
                    len(found) != end - start + 1 or set(cards).intersection(found)):
                report["error"] = "incomplete_product_page"
                break
            cards.update(found)
            expected, previous_end = total, end
            if end == total:
                break
        if expected is None or len(cards) != expected:
            continue
        for product_id, (url, variant, title, brand, amount, weight) in cards.items():
            if not weight:
                detail = fetch(url)
                if detail["ok"] and urlsplit(detail["url"]).hostname in HOSTS:
                    weight = detail_weight(detail["html"], amount)
                key = str(detail.get("status") or detail.get("error") or "unknown")
                detail_results = report.setdefault("detail_http", {})
                detail_results[key] = detail_results.get(key, 0) + 1
                if not weight:
                    report["missing_weight"] = report.get("missing_weight", 0) + 1
            source_id = f"leafly:{product_id}:{variant}"
            offers.append({
                "id": hashlib.sha256(f"{store_id}|{source_id}".encode()).hexdigest()[:20],
                "retailer": retailer, "store_id": store_id, "source_id": source_id,
                "product_name": title, "brand": brand, "observed_brand": brand, "strain": "",
                "category": category, "package_g": None, "price": amount, "url": url,
                "checked_at": checked_at, "source_method": "leafly_menu_card",
                "stock_status": "not_verified", "weight_status": "source_explicit" if weight else "unverified",
                "raw_source": {"title": title, "weight_label": weight, "observed_price": amount},
            })
    return offers, pages
