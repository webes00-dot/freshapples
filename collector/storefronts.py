"""Store-bound listings from public category and featured pages."""
import json
import re

from flowhub_adapter import card_nodes
from package_weights import label_grams
from tymber_adapter import Tree


def offer(path, title, brand, category, grams, price):
    return dict(url=path, product_name=title, brand=brand, observed_brand=brand,
                category=category, strain="", package_g=grams, price=price,
                source_id=path, source_method="retail_menu_row", weight_status="advertised_card",
                stock_status="not_verified", raw_source={"title": title, "weight_label": f"{grams:g}g",
                                                        "variant_id": path})


FIVE_D = "https://5ddispensary.com/shop/"
TYPES = {"flower": "Flower", "pre-rolls": "Preroll", "vapes": "Vape", "concentrates": "Concentrates"}


def five_d(html, slug):
    if slug not in TYPES:
        return []
    stream = []
    for raw in re.findall(r'<script[^>]*>self\.__next_f\.push\((.*?)\)</script>', html, re.S):
        try:
            part = json.loads(raw)
            if isinstance(part, list) and len(part) > 1 and part[0] == 1 and isinstance(part[1], str):
                stream.append(part[1])
        except ValueError:
            continue
    payload = "".join(stream)
    offers = {}
    for m in re.finditer(r'"products":(?=\[)', payload):
        try:
            products, _ = json.JSONDecoder().raw_decode(payload, m.end())
        except ValueError:
            continue
        for p in products:
            if not isinstance(p, dict) or p.get("in_stock") is not True or p.get("category_slug") != slug:
                continue
            path = f"{p.get('brand_slug', '')}/{p.get('slug', '')}"
            weight = label_grams(f"{p.get('weight_amount')}{p.get('uom')}")
            price = p.get("price")
            if (not re.fullmatch(r"[\w-]+/[\w-]+", path) or not weight or not p.get("name")
                    or type(price) not in (int, float) or not 0 < price < 10000):
                continue
            offers[path] = offer(FIVE_D + path, p["name"], p.get("brand_name") or "", TYPES[slug], weight, price)
    return list(offers.values())


def green_goods(html, url):
    store = re.fullmatch(r"https://visitgreengoods.com/shop-minnesota/store/(\d+)/featured/?", url)
    if not store or set(re.findall(r'data-store-id="(\d+)"', html)) != {store[1]}:
        return []
    tree = Tree()
    tree.feed(html)
    offers = {}
    for card in card_nodes(tree.root):
        if not card.attrs.get("class", "").startswith("_productCard_"):
            continue
        text = card.text()
        if not text.endswith("Add to bag") or re.search("sold out|out of stock", text, re.I):
            continue
        nodes = list(card_nodes(card))
        ids = [n.attrs.get("value") for n in nodes if n.tag == "input" and n.attrs.get("name") == "productId"]
        if len(ids) != 1 or not (ids[0] or "").isdigit():
            continue
        for link in nodes:
            path = link.attrs.get("href", "")
            if link.tag != "a" or not re.fullmatch(rf"/shop-minnesota/products/{ids[0]}/[\w-]+", path):
                continue
            parts = [n.text() for n in card_nodes(link) if n.tag in ("span", "p") and not n.children]
            if len(parts) < 3:
                continue
            category = {"pre-roll": "Preroll", "flower": "Flower", "vape": "Vape",
                        "concentrate": "Concentrates"}.get(parts[0].lower().split(" ")[-1])
            if not category:
                continue
            tail = text.split(link.text(), 1)[-1]
            amounts = re.findall(r"\$([0-9]+(?:\.\d+)?)(?:/([.\d]+g))?", tail)
            if len(amounts) != 1:
                continue
            price, label = amounts[0]
            if category == "Preroll" and (pack := re.search(r"([.\d]+g) per pack$", parts[-1])):
                label = pack[1]
            elif category == "Vape" and re.fullmatch(r"\d+mg", parts[-1]):
                label = f"{int(parts[-1][:-2])/1000}g"
            grams = label_grams(label)
            if not grams or not 0 < float(price) < 10000:
                continue
            title = re.sub(r"\s*\[[.\d]+m?g\]$", "", parts[1])
            brand = re.split(r"\s+(?:\d+ Pack|Premium Flower|Mini Buds|Mixed Buds|Whole Flower|Flower|Live Terps|Live Resin|Disposable|Cartridge)\b", parts[2], 1, flags=re.I)[0]
            if brand == parts[2]:
                brand = ""
            product_url = "https://visitgreengoods.com" + path
            offers[path] = offer(product_url, title + " | " + parts[2], brand, category, grams, float(price))
    return list(offers.values())
