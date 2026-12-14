import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from collector import scan_target
from retail_menu_adapter import extract_cards as retail_rows
from sweede_adapter import extract_cards as sweede_rows
from tymber_storefront import extract_cards as tymber_rows


class RetailerCoverageTests(unittest.TestCase):
    def test_flowhub_custom_domain_follows_its_own_recreational_categories(self):
        base = "https://example.com/rec/menu"
        category = "https://example.com/rec/flower/c/abc"
        layout = '''
          <a href="/med/flower/nb/x">Medical flower</a>
          <a href="/rec/edibles/nb/x">Edibles</a>
          <a href="/rec/flower/c/abc">Flower</a>
          <span class="flowhub-product-card-link"></span>
        '''
        product = '''
          <div class="flowhub-product-card">
            <a class="flowhub-product-card-link" href="/rec/flower/pdp/example/v/sku"></a>
            <p class="product-name">Example - 3.5g</p><p class="product-brand">Example Grower</p>
            <p class="product-category">Flower</p><p class="product-pricing">$40.00</p>
            <p class="product-pricing">/ 3.5g</p>
          </div>
        '''
        pages = {base: layout, category: product}

        def fetch(url, **kwargs):
            return {"ok": True, "status": 200, "url": url, "html": pages[url]}

        target = {"verified_direct_menu_url": base, "retailer": "Example", "license": "LOCATION"}
        with patch("collector.fetch", side_effect=fetch):
            _, rows = scan_target(target, [], "2026-12-14T01:00:00+00:00", 0)
        self.assertEqual([(row["store_id"], row["category"], row["price"]) for row in rows],
                         [("LOCATION", "Flower", 40)])

    def test_retail_rows_use_current_price_and_skip_ambiguous_packages(self):
        def row(key, weight):
            return f'''
              <li class="prow" data-id="{key}">
                <a href="/menu/{key}" data-open-id="{key}">Blueberry</a>
                <div class="pmeta"><b>Named Grower</b> · {weight}</div>
                <div class="pprice"><s>$50</s><span class="price">$40.00</span></div>
              </li>
            '''
        html = ('<section id="sec-flower">' + row("flower", "3.5g") + row("ambiguous", "3.5g / 7g")
                + '</section><section id="sec-gummies">' + row("gummy", "3.5g") + '</section>')
        rows = retail_rows(html, "https://example.com/menu")
        self.assertEqual([(r["source_id"], r["price"], r["package_g"]) for r in rows], [("flower", 40, 3.5)])

    def test_tymber_only_uses_in_stock_items_and_keeps_deli_price_variants(self):
        category = {"slug": "deli-flower", "is_active": True}
        product = {"name": "Example", "in_stock": True, "is_active": True,
                   "store_url": "https://example.com/shop/products/deli-flower/example",
                   "weight_prices": [
                       {"weight_key": "GRAM", "price": {"amount": 1200, "currency": "usd"}},
                       {"weight_key": "ONE_EIGHTTH", "price": {"amount": 3500, "currency": "usd"}},
                   ]}
        data = {"page": "/[shop]/categories/[category]", "props": {"pageProps": {
            "category": {"attributes": category}, "products": {"data": {"objects": [
                {"id": 1, "type": "products", "attributes": product},
                {"id": 2, "type": "products", "attributes": {**product, "in_stock": False}},
            ]}}
        }}}
        html = '<script id="__NEXT_DATA__">' + json.dumps(data) + '</script>'
        rows, _ = tymber_rows(html, "https://example.com/shop/categories/deli-flower/")
        self.assertEqual([(r["package_g"], r["price"]) for r in rows], [(1, 12), (3.5, 35)])
        self.assertEqual(len({r["source_id"] for r in rows}), 2)

    def test_sweede_uses_local_recreational_product_and_single_unit_price(self):
        data = {"ROOT_QUERY": {"officeProductList:officeSlug:store,filter:{},priceType:recreational,limit:40":
                              {"list": [{"__ref": "Product:a"}, {"__ref": "Product:b"}]}},
                "Category:a": {"name": "Bud"}}
        data["Product:a"] = {"officeSlug": "store", "isMedicalCustomersOnly": False, "id": "123",
                             "name": "Unbound Example 3.5g", "slug": "example",
                             "category": {"__ref": "Category:a"}, "positions": [
                                 {"quantity": 2, "rangeFrom": 2, "price": 70},
                                 {"quantity": 2, "rangeFrom": 1, "price": 40},
                             ]}
        data["Product:b"] = {**data["Product:a"], "officeSlug": "other"}
        html = "<script>window.__POT_APOLLO_STATE=" + json.dumps(data) + ";</script>"
        rows = sweede_rows(html, "https://example.com/dispensary/store/menu")
        self.assertEqual([(r["brand"], r["price"]) for r in rows], [("Unbound", 40)])


class DiscoveryTests(unittest.TestCase):
    def test_standalone_store_binding(self):
        from dutchie_adapter import discover_store
        url = "https://example.org/stores/east/products/flower"
        key = "a" * 24
        row = dict(id=key, cName="east", address="1 Main St, Minneapolis, MN 55401")
        state = {"query": {"cName": "east"}, "props": {"pageProps": {
            "initialApolloState": {"Dispensaries:" + key: row}}}}
        def page():
            return 'https://assets2.dutchie.com/<script id="__NEXT_DATA__">' + json.dumps(state) + '</script>'
        base, settings = discover_store(url, page())
        self.assertEqual(base, "https://example.org/stores/east")
        self.assertEqual(settings["store_id"], key)
        self.assertEqual(settings["categories"], ["Flower", "Pre-Rolls", "Vaporizers", "Concentrate"])
        self.assertIsNone(discover_store(url.replace("east", "west"), page()))
        row["address"] = "1 Main St, Madison, WI 53703"
        self.assertIsNone(discover_store(url, page()))

    def test_linked_menu(self):
        from collector import linked_flowhub
        link = '<a href="https://east.dispensary.shop/rec/menu">'
        self.assertEqual(linked_flowhub(link, "A"), "https://east.dispensary.shop/rec/menu")
        self.assertIsNone(linked_flowhub(link + link.replace("east", "west"), "A"))
        self.assertIsNone(linked_flowhub(link.replace("/rec/", "/med/"), "A"))

    def test_native_menu_paths(self):
        from tymber_storefront import category_pages
        html = """tymber-s3.imgix.net<script id="__NEXT_DATA__">{}</script>
          <a href="/menu/categories/flower"><a href="/menu/categories/edibles">
          <a href="https://other.example/menu/categories/vapes">"""
        self.assertEqual(category_pages(html, "https://example.org/menu/"),
                         ["https://example.org/menu/categories/flower"])
