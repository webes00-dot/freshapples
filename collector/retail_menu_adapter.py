"""Read priced menu rows that link to a retailer's own product pages."""
import re
from urllib.parse import urljoin, urlsplit

from flowhub_adapter import card_nodes, PRICE
from package_weights import label_grams
from tymber_adapter import Tree


CATEGORIES = {
    "sec-flower": "Flower", "sec-prerolls": "Preroll",
    "sec-vapes": "Vape", "sec-concentrates": "Concentrates",
}


def extract_cards(html, menu_url):
    menu = urlsplit(menu_url)
    if menu.path.rstrip("/") != "/menu" or 'class="prow"' not in html:
        return []
    tree = Tree()
    tree.feed(html)
    offers = []
    for section in card_nodes(tree.root):
        category = CATEGORIES.get(section.attrs.get("id")) if section.tag == "section" else None
        if not category:
            continue
        for row in card_nodes(section):
            sku = row.attrs.get("data-id")
            if row.tag != "li" or not sku or "prow" not in row.attrs.get("class", "").split():
                continue
            nodes = list(card_nodes(row))
            links = [n for n in nodes if n.tag == "a" and n.attrs.get("data-open-id") == sku]
            metadata = [n for n in nodes if "pmeta" in n.attrs.get("class", "").split()]
            prices = [n for n in nodes if "price" in n.attrs.get("class", "").split()]
            if len(links) != 1 or len(metadata) != 1 or len(prices) != 1:
                continue
            if re.search(r"\b(?:sold out|out of stock|coming soon)\b", row.text(), re.I):
                continue
            link = links[0]
            product = urlsplit(urljoin(menu_url, link.attrs.get("href", "")))
            if (product.scheme != "https" or product.netloc != menu.netloc
                    or not re.fullmatch(r"/menu/[\w-]+/?", product.path)):
                continue
            name = link.text()
            brand_nodes = [n.text() for n in card_nodes(metadata[0]) if n.tag == "b"]
            fields = metadata[0].text().split("·")
            weights = [(field.strip(), label_grams(field)) for field in fields]
            weights = [(label, weight) for label, weight in weights if weight]
            amount = PRICE.fullmatch(prices[0].text())
            if not name or len(weights) != 1 or not amount or not 0 < float(amount[1]) < 10000:
                continue
            label, grams = weights[0]
            brand = brand_nodes[0] if len(brand_nodes) == 1 else ""
            offers.append({
                "url": product._replace(query="", fragment="").geturl(),
                "source_id": sku, "product_name": name, "observed_product_name": name,
                "brand": brand, "observed_brand": brand, "strain": name, "category": category,
                "package_g": grams, "price": float(amount[1]), "source_method": "retail_menu_row",
                "stock_status": "not_verified", "weight_status": "advertised_card",
                "raw_source": {"title": name, "weight_label": label, "variant_id": sku},
            })
    return offers
