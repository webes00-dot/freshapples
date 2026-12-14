import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collector import scan_target
from wm_store import parse_product

ROW = dict(licenseType="recreational", isOnlineOrderable=True, priceVisibility="visible",
           edgeCategory={"slug":"buds", "ancestors":[{"slug":"flower"}]}, menuId=3, id=1,
           prices={"unit":{"price":45}}, name="Sample | Buds | 3.5g")
TARGET = dict(license="A-AUR", retailer="Sample", verified_direct_menu_url="https://example.wm.store/discover")


def page(n, items, license_id="A"):
    data = {"meta":{"totalMenuItems":2}, "data":items}
    query = {"queryKey":["listingMenu", f"page={n}&page_size=1"],"state":{"data":data}}
    listing = dict(listingSubDomain={"subdomain":"example"},listing=dict(state="Minnesota",license_number=license_id,menu_id=3))
    payload = {"props":{"storeInitialState":{"listing":listing},"dehydratedState":{"queries":[query]}}}
    return dict(ok=True,status=200,url=f"https://example.wm.store/?page={n}",
                html='<script id="__NEXT_DATA__">' + json.dumps(payload) + '</script>')


class WMTests(unittest.TestCase):
    def test_pagination_and_licence(self):
        with patch("wm_store.time.sleep"), patch("collector.fetch",side_effect=[page(1,[ROW]),page(2,[dict(ROW,id=2)])]):
            statuses, products = scan_target(TARGET, [], "now", 0)
        self.assertEqual(len(set(p["id"] for p in products)),2)
        self.assertEqual([r["count"] for r in statuses],[1,1])
        with patch("collector.fetch",return_value=page(1,[ROW],"B")):
            statuses, products = scan_target(TARGET, [], "now", 0)
        self.assertFalse(products)
        self.assertIn("error",statuses[0])

    def test_filter(self):
        for change in [dict(menuId=4),dict(isOnlineOrderable=False),dict(licenseType="medical"),
                       dict(edgeCategory={"slug":"edibles"}),dict(name="510 Battery 1g"),
                       dict(prices={"gram":[dict(price=40,label="1 g")]}),dict(priceVisibility="hidden")]:
            self.assertFalse(list(parse_product(dict(ROW,**change),3,"url")))

    def test_multipack(self):
        item = dict(ROW, name="Sample | Minis | .5g each | 5pk", edgeCategory={"slug":"pre-roll"})
        row, = parse_product(item,3,"url")
        self.assertEqual(row["package_g"],2.5)
        self.assertEqual(row["raw_source"]["observed_title"],item["name"])

    def test_deli(self):
        item = dict(ROW, name="Sample Deli", prices={"gram":[dict(price=12,label="1 g")],
                    "ounce":[dict(price=40,label="1/8 oz")]})
        a,b = parse_product(item,3,"url")
        self.assertNotEqual(a["source_id"],b["source_id"])
        self.assertEqual([a["package_g"],b["package_g"]],[1,3.5])
