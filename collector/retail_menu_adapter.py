"""Read priced menu rows that link to a retailer's own product pages."""
import re
from urllib.parse import urljoin, urlsplit

from flowhub_adapter import card_nodes, PRICE, split_brand_and_strain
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


BLAINE = "https://www.blainedispensary.com/menu"
BLAINE_CATEGORIES = {"flower": "Flower", "pre-rolls": "Preroll", "vapes": "Vape",
                     "concentrates": "Concentrates"}


def blaine_cards(html, slug):
    """Match each product heading to the reservation on the same visible row."""
    if slug not in BLAINE_CATEGORIES:
        return []
    tree = Tree()
    tree.feed(html)
    offers = {}
    for row in card_nodes(tree.root):
        if row.tag != "li" or re.search(r"\b(sold out|out of stock|coming soon)\b", row.text(), re.I):
            continue
        nodes = list(card_nodes(row))
        keys = [n.attrs.get("data-track-product", "") for n in nodes
                if n.tag == "a" and n.attrs.get("data-track-category") == slug and n.text() == "Reserve"]
        if len(keys) != 1 or not re.fullmatch(r"[\w-]+", keys[0]):
            continue
        path = f"/menu/{slug}/{keys[0]}"
        titles = [n.text() for n in nodes if n.tag == "a" and n.attrs.get("href") == path]
        prices = [PRICE.fullmatch(n.text()) for n in nodes if n.tag == "span" and not n.children
                  and PRICE.fullmatch(n.text())]
        meta = next(([m.text() for m in n.children] for n in nodes if n.tag == "p"), [])
        if len(titles) != 1 or not titles[0] or len(prices) != 1 or not meta:
            continue
        grams = label_grams(meta[-1])
        price = float(prices[0][1])
        if not grams or not 0 < price < 10000:
            continue
        name = titles[0]
        fields = [s for s in meta[:-1] if not re.fullmatch(r"\d+ pack", s, re.I)]
        brand = fields[0] if fields else ""
        # Some headings are the brand and the subtitle contains the product.
        if re.search(r"\d\s*g\b", brand, re.I):
            name, brand = brand, name
        elif len(fields) > 1 and re.sub(r"\s", "", name.lower()) == re.sub(r"\s", "", brand.lower()):
            name = fields[1]
        if not brand:
            brand, _ = split_brand_and_strain(name)
        observed = name
        strain = ""
        if slug == "flower" and re.search(r" Flower [\d.]+g$", name, re.I):
            strain = re.sub(r" Flower [\d.]+g$", "", name, flags=re.I)
            if brand and strain.casefold().startswith(brand.casefold() + " "):
                strain = strain[len(brand):].strip()
        if slug == "pre-rolls":
            # The heading omits "pack". Require a separate count and a matching total.
            pack = re.search(r"([.\d]+)g pre-roll (\d+)$", name, re.I)
            if (pack and f"{pack[2]} pack" in meta and label_grams(pack[1] + "g")
                    and abs(label_grams(pack[1] + "g") * int(pack[2]) - grams) < 0.001):
                name += " pack"
            kit = re.fullmatch(r"(.+) DIY Pre-Roll Kit [\d.]+g", name, re.I)
            if kit and brand and kit[1].casefold().startswith(brand.casefold() + " "):
                strain = kit[1][len(brand):].strip()
        key = "blaine:" + path
        offers[key] = dict(url=f"{BLAINE}/{slug}/{keys[0]}", source_id=key, product_name=name,
                           observed_product_name=observed, brand=brand, observed_brand=brand, strain=strain,
                           category=BLAINE_CATEGORIES[slug], package_g=grams, price=price,
                           source_method="retail_menu_row", stock_status="not_verified",
                           weight_status="advertised_card",
                           raw_source=dict(title=name, observed_title=observed, weight_label=meta[-1], variant_id=key))
    return list(offers.values())
