import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish_offers as publisher


class PublishRefresh(unittest.TestCase):
    def test_refresh_between_batches(self):
        with patch.object(publisher, "_cached_token", None), patch.object(publisher, "_refresh_at", 0), \
             patch.object(publisher, "workflow_token", side_effect=["first", "second"]) as issue, \
             patch.object(publisher.time, "monotonic", side_effect=[0, 170, 181]), \
             patch("urllib.request.urlopen") as send:
            send.return_value.__enter__.return_value.read.return_value = b"{}"
            for expected in ["first", "first", "second"]:
                req = Request(publisher.ENDPOINT, data=b"[]", headers={"Authorization": "Bearer first"})
                publisher.request_json(req)
                self.assertEqual(req.get_header("Authorization"), "Bearer " + expected)
            self.assertEqual(issue.call_count, 2)
