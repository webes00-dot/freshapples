import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dutchie_adapter import CATEGORIES, product_offers


class DutchieAdapterTests(unittest.TestCase):
    def test_configured_menu_link_preserves_variant_identity_and_source_evidence(self):
        store = {"Name": "Example Resin", "Status": "Active", "type": "Concentrate",
                 "DispensaryID": "example-store", "cName": "example-resin", "_id": "example-id",
                 "brandName": "Example", "Options": ["1g", "2g"], "recPrices": [30, 55]}
        shop = "https://dutchie.com/stores/example"
        official_menu = "https://example.com/menu"
        args = ([store], shop, "example-store", "Concentrate", "Example", "example-license",
                CATEGORIES["Concentrate"][1], "2026-12-13T00:00:00+00:00")

        direct = list(product_offers(*args))
        linked = list(product_offers(*args, listing_url=official_menu))

        self.assertEqual(len(linked), 2)
        self.assertEqual([row["id"] for row in linked], [row["id"] for row in direct])
        self.assertEqual([row["price"] for row in linked], [30, 55])
        for row in linked:
            self.assertEqual(row["category"], "Concentrates")
            self.assertEqual(row["url"], official_menu)
            self.assertEqual(row["raw_source"]["product_url"], f"{shop}/product/example-resin")
