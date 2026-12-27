# PlayStation add-on playtime

December 27, 2026 · Vestigo 1.2.0 at 81fa5a2 · synthetic libraries

## Finding

Opening trophy details could repeatedly search the same play history for every add-on and every session without trophies. On a game with 12,500 sessions and 400 unlocks in 20 groups this calculation alone took 257 ms at the median.

The calculation now records each group's first and last evidence as it labels sessions. It keeps the nearest trophy-bearing sessions in time order and accumulates each session once. A nested session keeps its own unlocks. For sessions without trophies, the earlier session still wins a tie and base game play can still be the closest match.

## Verification

- 86 tests passed across add-ons, achievements, provider outages and the trophy case. Includes permanent checks for equal gaps at the ends of add-on spans, nested sittings, and nearby base game play. Local HTTP requests used in-memory transport.
- Compared all fields against 1.2.0 for 600 generated libraries covering 4,144 add-on rows, including overlapping play, multiple trophy sets and imprecise windows. No differences.
- Compared complete results on each timed iteration. Both implementations ran on the same synthetic game in alternating order. Eleven samples per size after warm-up on a local Mac.

| Sessions | Trophies | Groups | Median before | Median after |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 16 | 3 | 0.414 ms | 0.300 ms |
| 1,000 | 80 | 8 | 6.224 ms | 1.883 ms |
| 5,000 | 200 | 16 | 43.132 ms | 8.305 ms |
| 12,500 | 400 | 20 | 257.023 ms | 20.997 ms |

These measurements cover the server calculation only. Device rendering, network time and provider requests are outside this comparison.
