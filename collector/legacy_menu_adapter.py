"""Read Location-specific VFI product cards."""

import re
from urllib.parse import urljoin, urlsplit

from tymber_adapter import GRAM_RE, PRICE_RE, Tree


def descendants(node):
    for child in node.children:
        yield child
        yield from descendants(child)


def extract_cards(html, menu_url):
    menu = urlsplit(menu_url)
    location = menu.path.rstrip("/")
    category_page = re.fullmatch(r"(/[-\w]+)/categories/(flower|pre-roll|vape)", location)
    if category_page:
        location = category_page[1]
    if menu.hostname == "legacycannabismn.com" and location == "/store":
        location = "/woodbury"
    if not re.fullmatch(r"/[\w-]+", location) or not (
            (menu.hostname == "legacycannabismn.com" and location == "/minneapolis") or
            "shop.vfitechnology.com/" in html):
        return []
    tree = Tree()
    tree.feed(html)
    offers = {}
    section = ""
    for anchor in descendants(tree.root):
        if anchor.tag == "h2":
            section = anchor.text().casefold()
        if anchor.tag != "a" or not anchor.parent:
            continue
        url = urlsplit(urljoin(menu_url, anchor.attrs.get("href", "")))
        if (url.scheme != "https" or url.netloc != menu.netloc
                or not re.fullmatch(re.escape(location) + r"/[^/]+/[^/]+/?", url.path)):
            continue
        fields = {klass: node.text() for node in anchor.children
                  for klass in node.attrs.get("class", "").split()}
        name = fields.get("bXAIXh", "")
        if re.search(r"\b(?:edibles?|gummies|beverages?|sold out|out of stock)\b", anchor.text(), re.I):
            continue
        price_tag = fields.get("pricetag", "")
        weight = GRAM_RE.match(price_tag)
        prices = PRICE_RE.findall(price_tag)
        if len(prices) == 2:
            old = [node.text() for node in descendants(anchor)
                   if "text-decoration-line-through" in node.attrs.get("class", "").split()]
            if len(old) == 1 and PRICE_RE.findall(old[0]) == prices[:1] and float(prices[1]) < float(prices[0]):
                prices = prices[1:]
        if not name or not weight or len(prices) != 1:
            continue
        grams, price = float(weight[1]), float(prices[0])
        if not 0 < grams <= 112 or not 0 < price < 10000:
            continue
        brand = fields.get("hfLbIE", "")
        title = name[len(brand):].lstrip(" -|") if brand and name.lower().startswith(brand.lower()) else name
        if category_page:
            category = {"flower": "Flower", "pre-roll": "Preroll", "vape": "Vape"}[category_page[2]]
        elif section == "flower" and re.search(r"%\s*THC.*\b(?:pouch|jar)\b", title, re.I):
            category = "Flower"
        elif re.search(r"\b(?:vapes?|carts?|cartridges?|disposables?|pens?)\b", title, re.I):
            category = "Vape"
        elif re.search(r"\b(?:pre[- ]?rolls?|joints?)\b", title, re.I):
            category = "Preroll"
        elif re.search(r"\b(?:rosin|resin|concentrate|badder|wax|sugar|shatter|diamonds|hash)\b", title, re.I):
            category = "Concentrates"
        elif re.search(r"\b(?:flower|buds?)\b", title, re.I):
            category = "Flower"
        else:
            continue
        strain = title.split(" / ")[0].strip() if re.search(r" / [0-9.]+% THC", title, re.I) else ""
        product_url = url._replace(query="", fragment="").geturl()
        offers[product_url] = {
            "url": product_url, "product_name": name, "brand": brand, "strain": strain,
            "category": category, "package_g": grams, "price": price, "price_selection": "card",
        }
    return list(offers.values())
