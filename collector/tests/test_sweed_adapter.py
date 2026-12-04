import unittest

from sweed_adapter import extract_cards


class SweedAdapterTests(unittest.TestCase):
    def test_uses_selected_weight_and_ignores_conditional_prices(self):
        def card(product, price, store="st-paul"):
            return f"""
            <div data-product-id="{product}">
              <div id="x-manufacturer">Pre-Rolls by Example Farms</div>
              <a data-landmark="product-link" href="/{store}/menu/pre-rolls-1/item-{product}">Example OG</a>
              <div id="x-properties">THC: 19% .35 g selected</div>
              <div id="x-amount">{price}</div>
            </div>
            """

        html = ('<script src="https://static-prime.sweedpos.com/web-ui-shop/x.mjs"></script>'
                + card(1, "$5.00") + card(2, "New Business $4.00") + card(3, "$5.00", "duluth"))
        offers = extract_cards(html, "https://shop.example.com/st-paul/menu")
        self.assertEqual(len(offers), 1)
        self.assertEqual(offers[0]["package_g"], 0.35)
        self.assertEqual(offers[0]["price"], 5.0)
        self.assertEqual(offers[0]["category"], "Preroll")
