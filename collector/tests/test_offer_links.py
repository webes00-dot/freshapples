import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_offer_links import link_key, verify_links


class OfferLinkTests(unittest.TestCase):
    def test_link_key_preserves_variant_query(self):
        self.assertEqual(
            link_key("https://Example.COM:443/pdp/item/?variant=2#details"),
            "https://example.com/pdp/item?variant=2",
        )
        self.assertEqual(link_key("https://user@example.com/pdp"), "")

    def test_repeated_missing_retires_but_temporary_failure_does_not(self):
        cases = [
            ([404, 410], 410, False),
            ([404, 200], None, True),
            ([404, 503], None, False),
            ([403], None, False),
            ([429], None, False),
            ([None], None, False),
        ]
        url = "https://example.com/pdp/item"
        for responses, retired_status, healthy in cases:
            with self.subTest(responses=responses), patch("check_offer_links.public_host", return_value=True):
                with patch("check_offer_links.link_status", side_effect=responses) as probe:
                    broken, verified = verify_links([url])
                    self.assertEqual(broken.get(url), retired_status)
                    self.assertEqual(url in verified, healthy)
                    self.assertEqual(probe.call_count, len(responses))
