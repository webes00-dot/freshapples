"""Cheeky Winona's embedded recreational menu."""
import json
from package_weights import label_grams, plausible_price

URL = "https://www.cheekywinona.com/menu"
HOST = "https://flowhub-proxy.frostycs.workers.dev"
CATEGORIES = {"Preroll":"Preroll", "Flower":"Flower", "Vapes":"Vape", "Concentrates":"Concentrates"}


def read_page(fetch, url):
    for attempt in range(3):
        result = fetch(url, timeout=25)
        if result.get("ok") or result.get("status") not in (None, 408, 502, 503, 504):
            return result
    return result


def scan(status, fetch):
    report = dict(status, connection="failed", extraction="cheeky_menu")
    try:
        page = read_page(fetch, URL)
        if not page.get("ok") or page["url"].rstrip("/") != URL or f'data-proxy="{HOST}"' not in page["html"]:
            raise ValueError("storefront changed")
        items = {}
        seen = set()
        total = None
        for _ in range(12):
            url = f"{HOST}/products?limit=100&offset={len(seen)}&group=product"
            response = read_page(fetch, url)
            if not response.get("ok") or response["url"] != url:
                raise ValueError("menu unavailable")
            data = json.loads(response["html"])
            if total is None:
                total = data["total"]
            if data["offset"] != len(seen) or data["total"] != total:
                raise ValueError("inconsistent pagination")
            for row in data["products"]:
                if row["productId"] in seen:
                    raise ValueError("duplicate product")
                seen.add(row["productId"])
                category = CATEGORIES.get(row["category"])
                if not category or "REC" not in row["licenseTypes"] or not row["inStock"]:
                    continue
                for opt in row["options"]:
                    price = opt["salePrice"] if opt["onSale"] else opt["price"]
                    grams = label_grams(opt["label"])
                    if not opt["inStock"] or not opt["variantId"] or not grams or not price or not plausible_price(category, grams, price):
                        continue
                    source = "cheeky:" + opt["variantId"]
                    title = row["name"]
                    items[source] = dict(url=URL, source_id=source, product_name=title, observed_product_name=title,
                        brand=row["brand"], observed_brand=row["brand"], strain="", category=category,
                        package_g=grams, price=price, source_method="retail_menu_row",
                        weight_status="advertised_variant", stock_status="listed",
                        raw_source=dict(title=title, weight_label=opt["label"], variant_id=source, observed_price=price))
            if len(seen) == total:
                report.update(connection="reachable", http_status=200, rows_read=total, count=len(items))
                return [report], list(items.values())
            if not data["products"]:
                break
        raise ValueError("incomplete menu")
    except (ValueError, TypeError, AttributeError, KeyError) as exc:
        report["error"] = str(exc)[:100]
        return [report], []
