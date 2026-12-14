import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collector import scan_target

HTML = """shop.vfitechnology.com/
<a href="/duluth/farm/sample"><div class="bXAIXh">Sample / 15% THC / 3.5g Jar</div>
<div class="pricetag">3.5g <span class="text-decoration-line-through">$52</span> $42</div></a>"""


class Duluth(unittest.TestCase):
    def test_categories(self):
        target = dict(retailer="Duluth", license="MICRO-L25-001072-02-AUR",
                      verified_direct_menu_url="https://duluthcannabiscompany.com/")
        def page(url, timeout):
            html = HTML if url.endswith("flower") else HTML.replace("/duluth/", "/another/")
            return dict(ok=True, url=url, html=html)
        with patch("collector.fetch", side_effect=page):
            reports, products = scan_target(target, [], "now", 0)
        self.assertEqual([r["url"].split("/")[-1] for r in reports], ["flower","pre-roll","vape"])
        item, = products
        self.assertEqual((item["category"],item["strain"],item["price"]), ("Flower","Sample",42))
