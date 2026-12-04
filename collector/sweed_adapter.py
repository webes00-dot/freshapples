"""Read store-specific product cards from public Sweed menus."""

import re
from urllib.parse import urljoin, urlsplit

from tymber_adapter import Tree


PLATFORM_ASSET = "static-prime.sweedpos.com/web-ui-shop/"
CATEGORIES = {"flower": "Flower", "pre-rolls": "Preroll", "vapes": "Vape",
              "concentrates": "Concentrates"}
PRICE = re.compile(r"\$\s*(\d{1,4}(?:\.\d{2})?)")
WEIGHT = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?|\.\d+)\s*g(?:rams?)?\b", re.I)


def descendants(node):
    for child in node.children:
        yield child
        yield from descendants(child)


def extract_cards(html, menu_url):
    menu = urlsplit(menu_url)
    path = menu.path.rstrip("/")
    if PLATFORM_ASSET not in html or not path.endswith("/menu"):
        return []
    tree = Tree()
    tree.feed(html)
    offers = {}
    for card in descendants(tree.root):
        if not card.attrs.get("data-product-id"):
            continue
        fields = {node.attrs["id"].rsplit("-", 1)[-1]: node.text()
                  for node in descendants(card) if "id" in node.attrs}
        links = [node for node in descendants(card)
                 if node.attrs.get("data-landmark") == "product-link"]
        if len(links) != 1:
            continue
        link = links[0]
        name = link.text()
        url = urlsplit(urljoin(menu_url, link.attrs.get("href", "")))
        if (not name or url.scheme != "https" or url.netloc != menu.netloc
                or not url.path.startswith(path + "/")
                or len(url.path[len(path) + 1:].strip("/").split("/")) != 2):
            continue
        label, _, brand = fields.get("manufacturer", "").partition(" by ")
        category = CATEGORIES.get(label.strip().lower())
        price = PRICE.fullmatch(fields.get("amount", ""))
        properties = fields.get("properties", "")
        sizes = WEIGHT.findall(properties) if properties.endswith(" selected") else []
        if not category or not price or len(sizes) != 1:
            continue
        grams, amount = float(sizes[0]), float(price[1])
        if not 0 < grams <= 112 or not 0 < amount < 10000:
            continue
        product_url = url._replace(fragment="").geturl()
        offers[product_url] = {
            "url": product_url, "product_name": name, "brand": brand.strip(), "strain": "",
            "category": category, "package_g": grams, "price": amount, "price_selection": "card",
        }
    return list(offers.values())
