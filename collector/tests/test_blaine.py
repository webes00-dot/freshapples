from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collector import scan_target
from retail_menu_adapter import BLAINE, blaine_cards

ROW = """<li><h3><a href="/menu/pre-rolls/example">Sample 0.5g 5 pack</a></h3>
<span><span>$40</span></span><p><span>Grower</span><span>5 pack</span><span>2.5g</span></p>
<a data-track-product="example" data-track-category="pre-rolls">Reserve</a></li>"""


class BlaineTests(unittest.TestCase):
    def test_scan_from_flower(self):
        target = dict(retailer="Blaine", license="A", verified_direct_menu_url=BLAINE + "/flower")
        def fetch(url):
            return dict(ok=True, url=url, status=200, html=ROW * 2)
        with patch("collector.fetch", side_effect=fetch):
            statuses, offers = scan_target(target, [], "now", 0)
        self.assertEqual([s["url"].split("/")[-1] for s in statuses],
                         ["flower", "pre-rolls", "vapes", "concentrates"])
        self.assertEqual(len(offers), 1)
        self.assertEqual((offers[0]["package_g"], offers[0]["price"]), (2.5, 40))

    def test_reject(self):
        for html in [ROW.replace("Reserve", "Sold out"), ROW.replace("2.5g", "5 pack"),
                     ROW.replace("/example", "/other"), ROW.replace("$40", "$40</span><span>$50")]:
            self.assertFalse(blaine_cards(html, "pre-rolls"))
        self.assertFalse(blaine_cards(ROW.replace("pre-rolls", "edibles"), "edibles"))

    def test_reversed_title(self):
        html = ROW.replace("Sample 0.5g 5 pack", "Example").replace("Grower", "Sample 0.5g 5 pack")
        item, = blaine_cards(html, "pre-rolls")
        self.assertEqual((item["brand"], item["product_name"]), ("Example", "Sample 0.5g 5 pack"))

    def test_pack_count_requires_independent_confirmation(self):
        row = ROW.replace("Sample 0.5g 5 pack", "Sample .5g Pre-Roll 5")
        item, = blaine_cards(row, "pre-rolls")
        self.assertEqual(item["product_name"], "Sample .5g Pre-Roll 5 pack")
        self.assertEqual(item["raw_source"]["observed_title"], "Sample .5g Pre-Roll 5")
        changed, = blaine_cards(row.replace("2.5g", "3g"), "pre-rolls")
        self.assertFalse(changed["product_name"].endswith("pack"))

    def test_flower_suffix(self):
        row = ROW.replace("pre-rolls", "flower").replace("Sample 0.5g 5 pack", "Grower Sample Flower 2.5g")
        self.assertEqual(blaine_cards(row, "flower")[0]["strain"], "Sample")
