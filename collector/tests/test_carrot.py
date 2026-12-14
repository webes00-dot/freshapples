import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from carrot_store import API, product, scan
from collector import scan_target

URL = "https://zhdispensary.com/store/le-roy/"
PAGE = dict(ok=True, url=URL, html=f'{API} CARROT_SPACE_KEY="sp_example" locId=1')
LOC = dict(id=1, enabled="StaffAndCustomers", name="Le Roy", addressLine2="Le Roy, MN, 55951")
ROW = dict(id="123", locationId=1, qty=1, masterCategorySlug="preroll", name="Example | Pre-Rolls 0.5 g | 2 ct",
           slug="example", brand="Farm", unitWeight=1, option1Name="1", option1Price=10, cashPriceRange="$10 - $50")


def results(page, row):
    return dict(results=[dict(found=2, page=page, hits=[dict(document=row)])])


class CarrotTests(unittest.TestCase):
    def test_multi_page(self):
        target = dict(license="test", retailer="Zenith", verified_direct_menu_url=URL)
        with patch("collector.fetch", return_value=PAGE), patch("carrot_store.request", side_effect=[
                dict(locations=[LOC]), results(1,ROW), results(2,dict(ROW,id="124",masterCategorySlug="edible"))]):
            statuses, offers = scan_target(target, [], "now", 0)
        self.assertEqual(statuses[0]["rows_read"],2)
        item, = offers
        self.assertEqual((item["price"],item["package_g"],item["category"]),(10,1,"Preroll"))

    def test_wrong_location_or_repeated_page(self):
        for responses in [[dict(locations=[dict(LOC,name="Other")])],
                          [dict(locations=[LOC]),results(1,ROW),results(1,ROW)]]:
            with patch("carrot_store.request",side_effect=responses):
                statuses, offers = scan({"url":URL},lambda _:PAGE)
                self.assertFalse(offers)
                self.assertIn("error",statuses[0])

    def test_exclusions(self):
        for change in [dict(locationId=2),dict(qty=0),dict(unitWeight=.5),dict(option1Name="5"),
                       dict(masterCategorySlug="cbd"),dict(masterCategorySlug="accessory"),dict(option1Price=0)]:
            self.assertIsNone(product(dict(ROW,**change), URL, 1))

    def test_title_weight_and_brand(self):
        r = product(dict(ROW,name="RCWM | Example | 1 g | 1 ct",brand="Preroll-IX",unitWeight=1.1),URL,1)
        self.assertEqual((r["brand"],r["strain"],r["package_g"]),("Redwood County Weed Management","Example",1))

    def test_company_boundary(self):
        from carrot_store import LOCATIONS
        license_id, config = next(iter(LOCATIONS.items()))
        page = dict(PAGE, url=config["page"], html=f'{API} carrotSpaceId=123')
        loc = dict(LOC, id=config["location"], name=config["name"], companyId=-1,
                   addressLine2="MN " + config["zip"])
        with patch("carrot_store.request", return_value=dict(locations=[loc])):
            reports, items = scan(dict(url=config["start"], license=license_id),lambda _:page)
        self.assertEqual(reports[0]["error"],"location mismatch")
        self.assertFalse(items)

    def test_cheeky_variants(self):
        import cheeky, json
        opt = dict(variantId="a", label="1g", price=20, salePrice=12, onSale=True, inStock=True)
        row = dict(productId="p",category="Flower",licenseTypes=["REC"],name="Example",brand="Farm",
                   inStock=True,options=[opt,dict(opt,variantId="b",inStock=False)])
        failures = [504]
        def fetch(url, timeout):
            if failures and url != cheeky.URL:
                return dict(ok=False,status=failures.pop())
            html = f'data-proxy="{cheeky.HOST}"' if url == cheeky.URL else json.dumps(
                dict(total=2,offset=0,products=[row,dict(row,productId="q",category="Cannabis Edibles")]))
            return dict(ok=True,url=url,html=html)
        reports, items = cheeky.scan({},fetch)
        self.assertEqual([item["price"] for item in items],[12])
