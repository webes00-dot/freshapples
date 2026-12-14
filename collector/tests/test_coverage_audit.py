from pathlib import Path
import sys
import unittest
import json
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scan_coverage import audit
from storefronts import five_d, green_goods
from dutchie_adapter import embedded_menu
from collector import scan_target


class CoverageTests(unittest.TestCase):
    def test_zero_and_partial(self):
        s = dict(license="a", retailer="shop", url="https://shop.example", visible_price_tokens=3, connection="reachable")
        a, = audit([s], [], {"a"})
        self.assertIn("lost prior coverage", a["flags"])
        self.assertIn("price text without captured products", a["flags"])
        s["native_category_results"] = [{"advertised_total": 30, "offers": 1}]
        a, = audit([s], [dict(store_id="a", category="Flower")], {"a"})
        self.assertEqual(a["flags"], ["single category", "below advertised count"])

    def test_embeds(self):
        url = "https://example.org/menu"
        script = 'https://dutchie.com/api/v2/embedded-menu/' + "a"*24 + '.js'
        self.assertIsNone(embedded_menu(script + " " + script.replace("a"*24, "b"*24), url))
        self.assertEqual(embedded_menu(script, url)[1]["listing_url"], url)

    def test_5d(self):
        p = dict(name="Test", category_slug="flower", slug="test", brand_slug="farm",
                 weight_amount="3.5", uom="g", price=33, in_stock=True)
        data = json.dumps({"products":[p, dict(p,slug="out",in_stock=False), dict(p,slug="excluded",category_slug="edibles")]}, separators=(",",":"))
        html = '<script>self.__next_f.push(' + json.dumps([1,data]) + ')</script>'
        self.assertEqual([x["price"] for x in five_d(html,"flower")], [33])
        self.assertFalse(five_d(html,"edibles"))

    def test_location_and_pack(self):
        html = """<div data-store-id="12"></div><div class="_productCard_example">
        <a href="/shop-minnesota/products/123/sour"><span>Hybrid pre-roll</span>
        <p>Sour [.35g]</p><p>Farm 5 Pack</p><p>1.75g per pack</p></a>
        <p>$35</p><input name="productId" value="123"><button>Add to bag</button></div>"""
        url = "https://visitgreengoods.com/shop-minnesota/store/12/featured"
        self.assertEqual(green_goods(html,url)[0]["package_g"],1.75)
        self.assertFalse(green_goods(html,url.replace("12","11")))
        self.assertFalse(green_goods(html.replace("pre-roll","edible"),url))
        self.assertFalse(green_goods(html.replace("$35","$35 $40"),url))

    def test_mixed_outlets(self):
        url = "https://example.org/"
        page = dict(url=url,ok=True,status=200,html='<a href="/stores/one"></a><a href="/stores/two"></a>')
        with patch("collector.fetch",return_value=page) as get:
            _,a=scan_target(dict(verified_direct_menu_url=url,license="a",retailer="A"), [], "now",0)
        get.assert_called_once()
        self.assertFalse(a)
