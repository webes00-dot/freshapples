import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "collector"), str(ROOT / "scripts")]
from flowhub_adapter import extract_cards
from package_weights import label_grams
from review_thc_products import explicit_grams
from stage_thc_history_backfill import package_grams


class PackageWeightTests(unittest.TestCase):
    def test_fractional_units_and_unknown(self):
        for label, grams in [("1/2 oz", 14), ("½ ounce", 14), ("1/8 OZ.", 3.5),
                             ("1 / 4 oz", 7), ("1/2 g", 0.5), ("0/0 oz", None),
                             ("each", None), ("", None), ("1", None)]:
            self.assertEqual(label_grams(label), grams, label)
            self.assertEqual(explicit_grams(label)[0], grams, label)
            self.assertEqual(package_grams({"weight_label":label}, {}), grams, label)

    def test_selected_price_is_paired_with_its_own_weight(self):
        html = '<a href="/rec/flower/pdp/sample/v/variant">ON SALE Sample 14g (1/2 oz.) Flower THC: 20% $200.00/1 oz $162.10/1/2 oz</a>'
        [record] = extract_cards(html, "https://example.dispensary.shop/rec/menu")
        self.assertEqual((record["price"], record["package_g"]), (162.10, 14))
        self.assertEqual(record["raw_source"]["weight_label"], "1/2 oz")
        self.assertEqual(record["raw_source"]["price_text"], "$162.10")
