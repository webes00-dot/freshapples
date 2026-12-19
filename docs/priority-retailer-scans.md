# Priority retailer scans

Use the retailer license as the scan key. Count captured offers in the observation ledger and published listings separately. Verify both after each scanner or menu change. The scheduled workflow runs at 8 a.m. and 8 p.m. Central Time.

| Retailer | Repeatable source | Verification |
| --- | --- | --- |
| Unanimous, Minneapolis | Read the recreational Sweede storefront's embedded menu data. For this license, recover a manufacturer and cultivar only where the visible title identifies both. | Compare against the public product link. Generic titles without a manufacturer stay in review. |
| Spark, Milaca | Read Carrot's location-specific public menu. Normalize its known brand prefixes and package suffixes with the priority identity parser. | Match the Milaca location, advertised package, and current price. Titles with ambiguous cultivar fields stay in review. |
| Mary Jane's, Battle Lake | Read the first-party homepage's public menu configuration and use its public product feed. Mirror the site's display and stock rules. | Compare with the menu section and keep the price basis as displayed, including tax. Exclude private or unavailable products and non-catalog categories. |
| Green Duck, Eagan | Read the public product sitemap, retain the Eagan store parameter, and parse in-stock USD offers from location-specific product page JSON-LD. | Report an incomplete pass if any expected source page has an unresolved failure. Use advertised weights and skip ambiguous multipacks. |
| Green Genie, Moorhead | The first-party shop embeds Jane store 7409. Jane's rendered product cards are visible, but the direct search request from the scan environment was blocked. | Obtain an approved outbound catalog feed or provider-supported integration. Verify category pagination, strain, brand, variant weight, and price before publishing. |

Keep retailer-directory cards separate from product identities. A reachable storefront with zero verified offers does not establish that a store has no inventory.
