"""Closed storefronts excluded from menu collection."""

import json
from pathlib import Path

CLOSED_RETAILER_IDS = {
    key.upper()
    for closure in json.loads(
        (Path(__file__).resolve().parents[1] / "config" / "retailer-closures.json").read_text(encoding="utf-8")
    )
    for key in closure["ids"]
}


def is_closed_retailer(*keys):
    return any(str(key or "").strip().upper() in CLOSED_RETAILER_IDS for key in keys)
