"""Read published prices on Tonka Flower and Green Lane Express's own menus."""

import re
from urllib.parse import urljoin, urlsplit

from legacy_menu_adapter import descendants
from package_weights import MASS, label_grams, plausible_price
from tymber_adapter import PRICE_RE, Tree

TONKA = "MICRO-L25-000476-01-AUR"
GREEN_LANE = "0002485-001-R"
MENUS = {
    TONKA: ("https://tonkaflower.com", "/shop/", "tonka_flower_menu", {
        "flower": "Flower", "pre-roll": "Preroll", "vapes": "Vape", "concentrates": "Concentrates",
    }),
    GREEN_LANE: ("https://greenlaneexpress.com", "/shop", "green_lane_vfi_menu", {
        "deli%20flower": "Deli Flower", "flower": "Flower", "prerolls": "Preroll",
        "vapes": "Vape", "concentrates": "Concentrates",
    }),
}


def has_class(node, name):
    return name in node.attrs.get("class", "").split()


def money(text):
    matches = PRICE_RE.findall(text)
    return float(matches[0]) if len(matches) == 1 else None


def tonka_weight(title):
    pack = re.search(rf"(?P<size>{MASS})\s*[x×]\s*(?P<count>\d+)\b", title, re.I)
    if pack:
        grams = label_grams(pack["size"])
        return grams * int(pack["count"]) if grams else None
    sizes = {label_grams(m[0]) for m in re.finditer(MASS, title, re.I)}
    return next(iter(sizes)) if len(sizes) == 1 else None


def tonka_card(card, origin):
    nodes = list(descendants(card))
    heading = next((n for n in nodes if n.tag == "h3"), None)
    link = next((n for n in heading.children if n.tag == "a"), None) if heading else None
    brand = heading.parent.children[0].text() if heading and heading.parent.children[0].tag == "span" else ""
    price = next((n for n in nodes if has_class(n, "tonka-shop-price")), None)
    if not link or not price:
        return
    href = link.attrs.get("href", "")
    product = re.fullmatch(r"/shop/product/[\w-]+-(\d+)/", href)
    old_price = next((n.text() for n in price.children if n.tag == "s"), "")
    prices = PRICE_RE.findall(price.text().removesuffix(old_price)) if old_price else PRICE_RE.findall(price.text())
    title = link.text()
    if not product or len(prices) != 1 or not title:
        return
    return urljoin(origin, href), product[1], title, brand, [(tonka_weight(title), float(prices[0]))]


def green_lane_card(card, origin):
    nodes = list(descendants(card))
    data = next((n for n in nodes if n.tag == "a" and any(has_class(c, "bXAIXh") for c in n.children)), None)
    if not data or re.search(r"\b(?:sold out|out of stock)\b", card.text(), re.I):
        return
    fields = {klass: node.text() for node in data.children
              for klass in node.attrs.get("class", "").split()}
    href = data.attrs.get("href", "")
    if not re.fullmatch(r"/shop/(?!categories/)[\w-]+/[\w-]+/?", href):
        return
    size_options = [n.text() for n in nodes if n.tag == "option" and "$" in n.text()]
    if not size_options:
        size_options = [fields.get("pricetag", "")]
    variants = []
    for option in size_options:
        grams = re.match(rf"^({MASS})", option, re.I)
        variants.append((label_grams(grams[1]) if grams else None, money(option)))
    return urljoin(origin, href), href.rstrip("/"), fields.get("bXAIXh", ""), fields.get("hfLbIE", ""), variants


def scan(status, fetch):
    license_id = status["license"]
    origin, root, method, categories = MENUS[license_id]
    if status["url"].rstrip("/") != (origin + root).rstrip("/"):
        return [dict(status, connection="failed", extraction="location_url_mismatch")], []
    offers = []
    reports = []
    for slug, category in categories.items():
        category_path = f"/shop/category/{slug}/" if license_id == TONKA else f"/shop/categories/{slug}"
        url = origin + category_path
        result = fetch(url, timeout=20)
        actual = urlsplit(result["url"]) if result.get("url") else None
        valid = result["ok"] and actual and actual.hostname == urlsplit(origin).hostname and actual.path.rstrip("/") == category_path.rstrip("/")
        items = []
        if valid:
            tree = Tree()
            tree.feed(result["html"])
            for node in descendants(tree.root):
                if license_id == TONKA and has_class(node, "tonka-shop-card"):
                    card = tonka_card(node, origin)
                elif license_id == GREEN_LANE and node.tag == "app-product-panel":
                    card = green_lane_card(node, origin)
                else:
                    continue
                if not card:
                    continue
                href, identifier, title, brand, variants = card
                for grams, price in variants:
                    if not title or not grams or not price or not plausible_price("Flower" if category == "Deli Flower" else category, grams, price):
                        continue
                    if license_id == GREEN_LANE and category == "Flower" and "deli flower" in title.lower():
                        continue
                    source = f"{method}:{identifier}:{grams:g}"
                    items.append(dict(url=href, source_id=source, brand=brand, observed_brand=brand,
                                      strain="", product_name=title, category=category, package_g=grams,
                                      price=price, source_method=method, weight_status="advertised_variant",
                                      price_selection="advertised_card", stock_status="not_verified",
                                      raw_source=dict(title=title, weight_label=f"{grams:g}g", variant_id=source,
                                                      observed_price=price)))
        offers.extend(items)
        reports.append(dict(status, url=url, connection="reachable" if valid else "failed",
                            extraction=method, count=len(items), http_status=result.get("status")))
    return reports, list({item["source_id"]: item for item in offers}.values())
