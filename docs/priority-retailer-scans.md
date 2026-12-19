# Priority retailer scans

Use the retailer license as the scan key. Count captured offers in the observation ledger and published listings separately. Verify both after each scanner or menu change. The scheduled workflow runs at 8 a.m. and 8 p.m. Central Time.

| Retailer | Repeatable source | Verification |
| --- | --- | --- |
| Unanimous, Minneapolis | Read the recreational Sweede storefront's embedded menu data. For this license, recover a manufacturer and cultivar only where the visible title identifies both. | Compare against the public product link. Generic titles without a manufacturer stay in review. |
| Spark, Milaca | Read Carrot's location-specific public menu. Normalize its known brand prefixes and package suffixes with the priority identity parser. | Match the Milaca location, advertised package, and current price. Titles with ambiguous cultivar fields stay in review. |
| Mary Jane's, Battle Lake | Read the first-party homepage's public menu configuration and use its public product feed. Mirror the site's display and stock rules. | Compare with the menu section and keep the price basis as displayed, including tax. Exclude private or unavailable products and non-catalog categories. |
| Green Duck, Eagan | Read the public product sitemap, retain the Eagan store parameter, and parse in-stock USD offers from location-specific product page JSON-LD. | Report an incomplete pass if any expected source page has an unresolved failure. Use advertised weights and skip ambiguous multipacks. |
| Green Genie, Moorhead | Jane store 7409 blocks the scanner's direct search. Read the public GopherBud mirror for 1321 Center Ave and retain the original observation timestamp. Use its shelf-price column and the Jane product links for store 7409. | The mirror is a secondary source. Reject pages older than 30 hours and keep the original observation URL. Jane's Roots Menu API is the option for an authenticated first-party feed. |

Keep retailer-directory cards separate from product identities. A reachable storefront with zero verified offers does not establish that a store has no inventory.

MN Grass Hero in Rice uses the same public Marijuana Software catalog feed as Mary Jane's. Read the menu configuration from the Rice storefront's own script, keep published items above the store's removal threshold, and use the displayed pre-tax price. Read packaged weights from explicit title or package-description fields. Use the declared pack count for pre-rolls and retain the original title. Keep unconfirmed brands blank.

For configured stores in `collector/menu_mirrors.py`, match the exact storefront address in the public GopherBud menu. Require an observation timestamp within 30 hours, use the before-tax shelf-price column, and require explicit brand and size evidence. Keep the original observation URL and timestamp on the offer. Link to the retailer menu when reachable and to the attributed price source otherwise. These are advertised snapshot prices, with current stock unverified. The adapter never substitutes a different branch's menu.

Farmer's Cannabis in Aitkin uses its location-specific Tymber menu. Retry one timeout with a longer request deadline before classifying the scan as failed.

Wildflower North Loop uses Twin City Cannabis's dated North Loop menu table, scoped to 212 N 2nd St, Suite 103. Read only explicitly priced package weights with identified brands. Reject old snapshots and ambiguous multipacks. Northeast follows its own separate menu mirror.
