#!/usr/bin/env python3
"""Persist public menu listings and dated prices in the catalog database."""

import argparse
from collections import Counter
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from check_offer_links import link_key, verify_links

ROOT = Path(__file__).resolve().parents[1]
ENDPOINT = "https://mntrees.co/api/internal/scanner-offers"
FIELDS = (
    "id", "retailer", "store_id", "product_name", "strain", "brand", "category",
    "package_g", "url", "source_id", "source_method", "weight_status",
    "price_selection", "checked_at", "observed_brand", "raw_source",
)

def publishable_rows(scan, offers):
    stores = {s["license"] for s in scan["statuses"] if s["connection"] == "reachable"}
    rows = {}
    for offer in offers:
        price = offer["price"]
        url = urlsplit(offer["url"])
        if (
            offer["store_id"] not in stores or not offer["id"] or not offer["product_name"]
            or offer["checked_at"] != scan["checked_at"]
            or not isinstance(price, (float, int)) or not 0 < price < 10000
            or url.scheme not in ("http", "https") or not url.hostname or url.username
        ):
            continue
        row = {key: offer.get(key) for key in FIELDS}
        row["price_cents"] = round(price * 100)
        if not row["raw_source"]:
            row["raw_source"] = {
                "title": offer.get("observed_product_name") or offer["product_name"],
                "weight_label": offer.get("weight_source"),
                "observed_package_g": offer.get("package_g"),
                "observed_price": price,
            }
        rows.setdefault(row["id"], row)
    return list(rows.values())


def request_json(request, attempts=1, retry_statuses=(404, 405, 429, 502, 503)):
    for attempt in range(attempts):
        if request.full_url == ENDPOINT and request.has_header("Authorization"):
            request.add_header("Authorization", f"Bearer {publish_token()}")
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if attempt + 1 == attempts or error.code not in retry_statuses:
                host = urlsplit(request.full_url).hostname
                raise RuntimeError(f"{request.get_method()} {host} returned HTTP {error.code}.") from None
            time.sleep(5)


def workflow_token():
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    token = os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
    query = urlencode({"audience": ENDPOINT})
    request = urllib.request.Request(
        url + ("&" if "?" in url else "?") + query,
        headers={"Authorization": f"Bearer {token}"},
    )
    return request_json(request)["value"]


# Full scans can outlast a five-minute GitHub Actions identity token.
_cached_token = None
_refresh_at = 0


def publish_token():
    global _cached_token, _refresh_at
    now = time.monotonic()
    if not _cached_token or now >= _refresh_at:
        _cached_token = workflow_token()
        _refresh_at = now + 180
    return _cached_token


def public_listing_ids(headers, checked_at=None):
    preview = {"checked_at": checked_at} if checked_at else {}
    request = urllib.request.Request(ENDPOINT, data=json.dumps(preview).encode(), headers={
        **headers, "X-MNtrees-Scan-Status": "public-ids",
    })
    ids = request_json(request, attempts=30, retry_statuses=(400, 404, 405, 429, 502, 503))
    if not isinstance(ids, list) or not all(isinstance(id_, str) and id_ for id_ in ids):
        raise RuntimeError("Invalid published listing IDs.")
    return set(ids)


def public_listing_delta(before, after):
    return {
        "listings_added": len(after - before),
        "listings_removed": len(before - after),
    }


def verified_rows(rows, headers):
    request = urllib.request.Request(ENDPOINT, data=b"{}", headers={
        **headers, "X-MNtrees-Scan-Status": "links",
    })
    current = request_json(request, attempts=18, retry_statuses=(400, 404, 405, 429, 502, 503))
    public_counts = Counter(key for offer in current if (key := link_key(offer.get("url"))))
    candidates = [link_key(row["url"]) for row in rows]
    links = dict.fromkeys((*public_counts, *(key for key in candidates if key)))
    broken, healthy = verify_links(links)
    retired = [{"key": key, "status": status, "offers_removed": public_counts[key]}
               for key, status in broken.items()]
    for start in range(0, len(retired), 100):
        request = urllib.request.Request(
            ENDPOINT, data=json.dumps(retired[start:start + 100]).encode(),
            headers={**headers, "X-MNtrees-Scan-Status": "retire-links"},
        )
        request_json(request, attempts=8)
    verified = [row for row, key in zip(rows, candidates)
                if key not in broken and (key in healthy or key in public_counts)]
    print(json.dumps({"links_checked": len(links), "links_confirmed_broken": len(broken),
                      "links_inconclusive": len(links) - len(broken) - len(healthy),
                      "candidate_offers_withheld": len(rows) - len(verified)}))
    return verified


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--status-file", type=Path, help="Publish a fresh scan summary and save its JSON here")
    args = parser.parse_args()

    data = ROOT / "collector" / "data"
    scan = json.loads((data / "latest_scan.json").read_text())
    offers = json.loads((data / "candidate_products.json").read_text())
    rows = publishable_rows(scan, offers)
    headers = {
        "Authorization": f"Bearer {publish_token()}",
        "Content-Type": "application/json",
        "User-Agent": "MNtrees-Scanner/1.0",
    }
    # The prior Worker rejects this body with 400 until the new route is live.
    readiness = urllib.request.Request(
        ENDPOINT, data=b"{}", headers={**headers, "X-MNtrees-Scan-Status": "ready-live-scan"},
    )
    request_json(readiness, attempts=18, retry_statuses=(400, 404, 405, 429, 502, 503))
    before = public_listing_ids(headers) if args.status_file else None
    rows = verified_rows(rows, headers)
    if args.status_file and not rows:
        raise RuntimeError("No menu offers verified. The previous completed scan is still public.")
    updated = added = recorded = unmapped = quarantined = enriched = 0
    for start in range(0, len(rows), 100):
        request = urllib.request.Request(
            ENDPOINT, data=json.dumps(rows[start:start + 100]).encode(),
            headers=headers,
        )
        result = request_json(request, attempts=8)
        updated += result["listings_written"]
        added += result["listings_added"]
        recorded += result["price_observations"]
        unmapped += result["unmapped_listings"]
        quarantined += result.get("quarantined_listings", 0)
        enriched += result.get("listings_enriched", 0)
    print(json.dumps({
        "retailers_scanned": scan["targets_checked"],
        "retailers_with_offers": len({row["store_id"] for row in rows}),
        "priced_listings": len(rows), "listings_written": updated, "listings_enriched": enriched,
        "listings_added": added, "price_observations": recorded,
        "unmapped_listings": unmapped, "quarantined_listings": quarantined,
    }))
    if rows and unmapped == len(rows):
        raise RuntimeError("No scanned listings matched a retailer in the catalog database.")

    scan_preview = json.dumps({"checked_at": scan["checked_at"]}).encode()
    request = urllib.request.Request(ENDPOINT, data=scan_preview, headers={
        **headers, "X-MNtrees-Scan-Status": "master-cards",
    })
    print(json.dumps({"master_cards": request_json(request, attempts=18, retry_statuses=(400, 404, 405, 429, 502, 503))}))

    if args.status_file:
        report = {
            "checked_at": scan["checked_at"],
            **public_listing_delta(before, public_listing_ids(headers, scan["checked_at"])),
        }
        request = urllib.request.Request(
            ENDPOINT, data=json.dumps(report).encode(),
            headers={**headers, "X-MNtrees-Scan-Status": "publish-public"},
        )
        status = request_json(request, attempts=8)
        args.status_file.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
