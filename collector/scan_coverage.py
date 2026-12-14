"""Report each scanner target, including misses, without restoring older listings."""
from collections import Counter, defaultdict
import json
import os
import urllib.request


def previous_stores():
    try:
        with urllib.request.urlopen("https://mntrees.co/data/catalog.json", timeout=20) as response:
            return {row["retailer_id"] for row in json.loads(response.read(16_000_000))}
    except (OSError, ValueError, TypeError, KeyError):
        print("::warning::Previous public catalog unavailable for coverage comparison")
        return set()


def audit(statuses, products, previous):
    pages = defaultdict(list)
    categories = defaultdict(Counter)
    for row in statuses:
        pages[row["license"]].append(row)
    for row in products:
        categories[row["store_id"]][row["category"]] += 1
    records = []
    for key, sources in pages.items():
        counts = categories[key]
        flags = []
        if not counts:
            if key in previous:
                flags.append("lost prior coverage")
            if any(s.get("visible_price_tokens") for s in sources):
                flags.append("price text without captured products")
            elif all(s["connection"] != "reachable" for s in sources):
                flags.append("unreachable")
            else:
                flags.append("no eligible products confirmed")
        elif len(counts) == 1:
            flags.append("single category")
        children = [child for s in sources for field in ("native_category_results", "flowhub_category_results", "leafly_pages")
                    for child in s.get(field, [])]
        if any(s.get("error") or s["connection"] != "reachable" for s in sources) or any(
                c.get("error") or c.get("reachable") is False for c in children):
            flags.append("request or extraction failed")
        if any(isinstance(c.get("advertised_total"), int) and c["advertised_total"] > c["offers"]
               for c in children if "offers" in c):
            flags.append("below advertised count")
        if any("/featured" in row["url"] for row in sources):
            flags.append("featured page only")
        records.append(dict(store=key, retailer=sources[0]["retailer"], products=sum(counts.values()),
                            categories=dict(counts), flags=flags, urls=list(dict.fromkeys(s["url"] for s in sources))))
    return records


def summarize(records):
    flagged = [r for r in records if r["flags"]]
    print(f"Coverage review: {len(flagged)} of {len(records)} targets flagged")
    path = os.getenv("GITHUB_STEP_SUMMARY")
    if not path:
        return
    with open(path, "a", encoding="utf8") as out:
        print("### Menu coverage before publication\n\nStore | Products | Review | Starting link\n---|---:|---|---", file=out)
        for row in sorted(flagged, key=lambda r: ("lost prior coverage" not in r["flags"],r["retailer"])):
            fields = (row["retailer"], str(row["products"]), ", ".join(row["flags"]), row["urls"][0])
            print(" | ".join(x.replace("|", " ").replace("\n", " ").replace("<", "&lt;") for x in fields), file=out)
