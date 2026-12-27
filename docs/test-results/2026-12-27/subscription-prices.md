# Game prices and subscriptions

December 27, 2026 · Vestigo 1.2.0 at 81fa5a2 · synthetic libraries

## Reproductions

- Moving a title from a $9 plan to a $17 plan changed the second plan to $9 across the library. The price field kept the first value because the new name only filled an empty field.
- Switching a $49 purchase to a subscription and entering 9.999 displayed a validation error but erased the purchase. The first request saved the game before the second tried to save the rate.

Both failures reproduced on desktop and phone layouts. The editor now keeps each rate with its plan, explains the shared price and sends one ownership request. The server checks the original game and prices, saves both records together and clears cached settings after a rollback. The existing separate endpoints remain available.

## Verification

All 41 API and ownership checks passed, including deliberate failure on the second database write, preview rollback, invalid prices and a second client editing the price. All 23 browser checks passed across ownership, visibility, and multiple accounts. The 10 price scenarios also passed separately. The overlapping counts should not be added together. Local requests used an in-memory transport and synthetic data.

## Cost calculation

Previously Insights examined daily activity even with no subscriptions. It now starts with games on plans and skips history entirely when none qualify. Tested with 2,500 games and 82,960 daily rows on a local Mac. Versions alternated on the same database. Every returned value matched.

| Games on plans | Median before | Median after |
| ---: | ---: | ---: |
| 0 | 9.006 ms | 0.156 ms |
| 1 | 8.806 ms | 0.222 ms |
| 25 | 12.887 ms | 4.316 ms |
| 250 | 17.551 ms | 9.497 ms |
| 2,500 | 31.034 ms | 26.734 ms |

31 readings each except 14 for all games on plans. For the all-games case the slowest sample rose from 33.363 to 37.878 ms. These are calculation timings, not network or whole-page timings.
