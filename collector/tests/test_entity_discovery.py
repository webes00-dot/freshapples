import json
from pathlib import Path
import sqlite3
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from discover_entities import Names, REVIEWED_MENU_IDENTITIES, discover_products, review, strain_name, target_rows
from flowhub_adapter import extract_cards


OPERATIONS = json.loads((Path(__file__).resolve().parents[2] / "src" / "scanner-entity-queries.json").read_text())


class EntityDiscoveryTests(unittest.TestCase):
    def test_strain_candidates_exclude_brand_and_package_text(self):
        for title, brand, category, expected in [
            ("Pot Corn Potcorn- Gummibears 1/8", "Potcorn", "flower", "Gummibears"),
            ("North Park Fog Dog 1/4", "Northpark", "flower", "Fog Dog"),
            ("Turtle Taffy 1/8th", "Northpark", "flower", "Turtle Taffy"),
            ("Marawanna Tropic Fresca- Live Rosin", "Marawanna", "concentrate", "Tropic Fresa"),
            ("Little Stick by Verist Fields Platinum Jesus - 0.35g pre-roll - 5 pack", "Verist Fields", "preroll", "Platinum Jesus"),
            ("Verist Fields Platinum Jesus 5x0.35g(5pk)", "Verist Fields", "preroll", "Platinum Jesus"),
            ('"Little Stick" Double Sour Grape .35g 5pk', "Verist Fields", "preroll", "Double Sour Grape"),
            ("“Little Stick” Mimosa Ice .35g 5pk", "Verist Fields", "preroll", "Mimosa Ice"),
            ('"Little Stick" Valley Frost .35g 5pk', "Verist Fields", "preroll", "Valley Frost"),
            ("Verist Fields Valley Frost 5 x 0.35g", "Verist Fields", "preroll", "Valley Frost"),
            ("Verist Fields Valley Frost 0.35g × 5", "Verist Fields", "preroll", "Valley Frost"),
            ("Unbound Mac V2", "Unbound", "flower", "Mac V2"),
            ("Verist Fields Double Sour Grape Little Stix- Verist", "Verist Fields", "preroll", "Double Sour Grape"),
            ("OFFER CONDITIONS APPLY North Park Fog Dog- MinniRolls 10 pack", "Northpark", "preroll", "Fog Dog"),
        ]:
            with self.subTest(title=title):
                self.assertEqual(strain_name(title, brand, category), expected)

        indexes = {
            "brand": Names([{"canonical_name": "Good Greens", "aliases": "Good Green"},
                            {"canonical_name": "Leaf Line", "aliases": ""}], []),
            "strain": Names([], []),
        }
        offers = [{"url": "https://example.dispensary.shop/rec/preroll/pdp/example/v/v1",
                   "store_id": "store-one", "category": "Preroll",
                   "source_method": "flowhub_html_card_review_only", "observed_brand": "leaf line",
                   "observed_product_name": "Good Green | Hybrid | 1g | 2 ct"}]
        self.assertEqual(discover_products(offers, indexes), ([], []))

    def test_confirmed_listing_supersedes_conflicting_scanner_brand(self):
        domain, variant = next(iter(REVIEWED_MENU_IDENTITIES)).split("/")
        indexes = {
            "brand": Names([{"canonical_name": "Good Greens", "aliases": "Good Green"}], []),
            "strain": Names([], []),
        }
        offer = {"url": f"https://{domain}/rec/preroll/pdp/updated-listing-slug/v/{variant}",
                 "store_id": "store-one", "category": "Preroll",
                 "source_method": "flowhub_html_card_review_only", "observed_brand": "leaf line",
                 "observed_product_name": "Good Green | Hybrid | 1g | 2 ct"}
        _, events = discover_products([offer], indexes)
        self.assertEqual(events, [])

    def test_structured_flowhub_identity_is_matched_to_the_exact_card(self):
        variant = {"variant_id": "v1", "brand": "Example Farms", "product_name": "Plum Pie | 3.5g"}
        page = '<script>__remixContext.p(' + json.dumps([variant]) + ');</script>'
        page += '<a href="/rec/flower/pdp/plum-pie/v/v1">Example Farms Plum Pie Flower $20.00 / 3.5g</a>'
        page += '<a href="/rec/flower/pdp/lemon-pie/v/v2">Example Farms Lemon Pie Flower $20.00 / 3.5g</a>'
        card, other = extract_cards(page, "https://example.dispensary.shop/rec/menu")
        self.assertEqual(card["observed_brand"], "Example Farms")
        self.assertEqual(card["observed_product_name"], "Plum Pie | 3.5g")
        self.assertIsNone(other["observed_brand"])

    def test_master_insert_respects_aliases_and_is_safe_to_repeat(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""
          CREATE TABLE brands (canonical_name TEXT COLLATE NOCASE UNIQUE, research_status TEXT, raw_json TEXT, updated_at TEXT);
          CREATE TABLE strains (canonical_name TEXT COLLATE NOCASE UNIQUE, review_status TEXT, raw_json TEXT, updated_at TEXT);
          CREATE TABLE review_queue (entity_type TEXT, entity_key TEXT, reason TEXT, payload_json TEXT);
        """)
        indexes = {
            "brand": Names([], [{"observed_name": "Existing Farms", "canonical_name": "Existing Cannabis"}]),
            "strain": Names([{"canonical_name": "Blue Dream", "aliases": "Blue Test"}], []),
        }
        common = {"category": "Flower", "source_method": "flowhub_html_card_review_only",
                  "url": "https://example.dispensary.shop/rec/flower/pdp/plum-pie/v/v1", "store_id": "store-one"}
        offers = [
            {**common, "observed_brand": "Existing Farms", "observed_product_name": "Blue Test | 3.5g"},
            {**common, "observed_brand": "One Example", "observed_product_name": "Plum Pie | 3.5g | 22%"},
            {**common, "store_id": "store-two", "url": "https://another.dispensary.shop/rec/flower/pdp/plum-pie/v/v2",
             "observed_brand": "One Example", "observed_product_name": "Plum Pie | 3.5g"},
            {**common, "observed_brand": "Single Source", "observed_product_name": "Indica Blend | 3.5g"},
            {**common, "observed_brand": "One Example", "observed_product_name": "BlueDream"},
        ]
        commands, events = discover_products(offers, indexes)
        for command in commands * 2:
            db.execute(OPERATIONS[command["operation"]]["sql"], command["params"])
        self.assertEqual(db.execute("SELECT canonical_name FROM brands").fetchall(), [("One Example",)])
        self.assertEqual(db.execute("SELECT canonical_name FROM strains").fetchall(), [("Plum Pie",)])
        self.assertIn(("strain", "BlueDream", "scanner_identity_uncertain"), [e[:3] for e in events])
        self.assertIn(("brand", "Single Source", "scanner_single_source"), [e[:3] for e in events])
        for _ in range(2):
            command = review("strain", "plum pie", "scanner_new_entity", offers[1])
            db.execute(OPERATIONS[command["operation"]]["sql"], command["params"])
        self.assertEqual(db.execute("SELECT count(*) FROM review_queue").fetchone(), (1,))

    def test_buds_is_never_discovered_as_a_brand(self):
        indexes = {"brand": Names([], []), "strain": Names([], [])}
        offers = [{"url": "https://example.com/store/one", "store_id": "store-one",
                   "category": "Flower", "source_method": "legacy_html_card",
                   "observed_brand": label, "observed_strain": "Purple Octane"}
                  for label in ("Buds", " BUDS ", "buds.")]
        commands, _ = discover_products(offers, indexes, publish_observed_brands=True)
        self.assertNotIn("publish_observed_brand", [command["operation"] for command in commands])

    def test_publish_single_observed_brand_and_skip_an_existing_alias(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""
          CREATE TABLE brands (canonical_name TEXT COLLATE NOCASE UNIQUE, research_status TEXT, raw_json TEXT, aliases TEXT);
          CREATE TABLE entity_aliases (entity_type TEXT, observed_name TEXT, canonical_name TEXT, action TEXT);
          CREATE TABLE catalog_entity_deletions (entity_type TEXT, entity_key TEXT COLLATE NOCASE);
          CREATE TABLE scanner_offers (source_url TEXT, public_json TEXT);
        """)
        indexes = {"brand": Names([], []), "strain": Names([], [])}
        offer = {
            "url": "https://example.com/store/one", "store_id": "store-one", "category": "Concentrate",
            "source_method": "legacy_html_card", "observed_brand": "Example Farms",
        }
        commands, _ = discover_products([offer], indexes, publish_observed_brands=True)
        self.assertEqual([command["operation"] for command in commands], ["publish_observed_brand"])
        sql = OPERATIONS["publish_observed_brand"]["sql"]
        params = commands[0]["params"]
        self.assertEqual(db.execute(sql, params).fetchall(), [])
        db.execute("INSERT INTO scanner_offers VALUES (?, ?)", (offer["url"], json.dumps(offer)))
        db.execute("INSERT INTO entity_aliases VALUES ('brand', ?, 'Example Co', 'normalize')",
                   (offer["observed_brand"],))
        self.assertEqual(db.execute(sql, params).fetchall(), [])
        db.execute("DELETE FROM entity_aliases")
        db.execute("INSERT INTO brands VALUES ('Existing Brand', 'scanner_hold', '{}', ?)",
                   ("One, Two; Three| Four\r\n eXample Farms ",))
        self.assertEqual(db.execute(sql, params).fetchall(), [])
        db.execute("DELETE FROM brands")
        self.assertEqual(db.execute(sql, params).fetchall(), [(offer["observed_brand"],)])
        db.execute("UPDATE brands SET canonical_name = 'Edited Name', research_status = 'reviewed'")
        self.assertEqual(db.execute(sql, params).fetchall(), [])
        self.assertEqual(db.execute("SELECT research_status FROM brands").fetchone(), ("reviewed",))

    def test_brand_discovery_honors_merges_and_reports_possible_duplicates(self):
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.executescript("""
          CREATE TABLE brands (canonical_name TEXT, research_status TEXT, raw_json TEXT, aliases TEXT);
          INSERT INTO brands VALUES
            ('Aurora Cannabis', 'reviewed', '{}', 'Aurora Cannabis LLC'),
            ('Verist Fields', 'reviewed', '{}', 'Verist; Mr. Birch'),
            ('Green Cross Corp', 'scanner_hold', '{}', 'Purple Prince/GreenCrossCorp.; Purple Prince'),
            ('No Coast Wellness', 'reviewed', '{}', 'No Coast'),
            ('Unbound', 'reviewed', '{}', ''),
            ('Lakeside Extracts', 'reviewed', '{}', 'Lakeside Canna');
        """)
        baseline = [{"canonical_name": "Mr. Birch", "aliases": None},
                    {"canonical_name": "Aurora Cannabis LLC", "aliases": None}]
        indexes = {"brand": Names([dict(row) for row in db.execute(OPERATIONS["brands"]["sql"])], [],
                                  fallback_rows=baseline),
                   "strain": Names([], [])}
        known = ("Aurora Cannabis LLC", "Mr. Birch", "Purple Prince/GreenCrossCorp.", "Lakeside Canna")
        uncertain = ("NoCoast", "Unbound Cannabis", "Example Co x Second Labs")
        offers = [{"url": f"https://example.com/product/{i}", "store_id": "store-one",
                   "source_method": "legacy_html_card", "observed_brand": label}
                  for i, label in enumerate((*known, *uncertain, "StayLIT"))]
        commands, events = discover_products(offers, indexes, publish_observed_brands=True)
        self.assertEqual([(row["operation"], row["params"][0]) for row in commands],
                         [("publish_observed_brand", "StayLIT")])
        self.assertEqual({label for _, label, reason, _ in events if reason == "scanner_identity_uncertain"},
                         set(uncertain))

    def test_publish_retailer_uses_location_identity_and_keeps_admin_edits(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""
          CREATE TABLE retailers (source_key TEXT UNIQUE, display_name TEXT, license_id TEXT,
                                  address TEXT, menu_url TEXT, website_url TEXT, raw_json TEXT);
          CREATE TABLE entity_aliases (entity_type TEXT, observed_name TEXT, canonical_name TEXT, action TEXT);
          CREATE TABLE catalog_entity_deletions (entity_type TEXT, entity_key TEXT COLLATE NOCASE);
        """)
        sql = OPERATIONS["publish_observed_retailer"]["sql"]
        original = ("MICRO-L25-000001-01-AUR", "Example Retailer", "100 Main St, Example, MN 55000",
                    "https://example.com/menu", None, "{}")
        self.assertEqual(db.execute(sql, original).fetchall(), [("Example Retailer",)])
        db.execute("UPDATE retailers SET display_name = 'Edited name'")
        self.assertEqual(db.execute(sql, original).fetchall(), [])
        self.assertEqual(db.execute(sql, ("MICRO-L25-000002-01-AUR", *original[1:])).fetchall(), [])
        self.assertEqual(db.execute("SELECT display_name FROM retailers").fetchall(), [("Edited name",)])

    def test_d1_targets_add_retailers_and_preserve_deeper_same_host_menu(self):
        legacy = [{"license": "a", "retailer": "A", "verified_direct_menu_url": "https://a.example/menu"}]
        current = [
            {"license_id": "a", "display_name": "A", "menu_url": "https://a.example/"},
            {"license_id": "b", "display_name": "B", "menu_url": "https://b.example/menu"},
            {"license_id": "c", "display_name": "C", "menu_url": "https://weedmaps.com/menu/c"},
        ]
        self.assertEqual(target_rows(current, legacy), legacy + [
            {"license": "b", "retailer": "B", "verified_direct_menu_url": "https://b.example/menu"},
        ])
