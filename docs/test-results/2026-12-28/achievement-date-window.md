# Preserving older years in a large achievement history

On #689 at f7445458, a fresh restore with 499 newer achievements lost the evidence for 2012. With 500 or more, it put all 1,800 minutes into 2017 despite earlier unlocks in 2012 and 2016. The total itself stayed correct. The query had collected the newest 500 dates before the history calculation discarded dates after tracking started.

Filter against the same tracking boundary the history calculation uses before applying the limit. This only selects evidence for the estimated hours. It keeps every achievement row and preserves a person's own dates.

- Ran an extra probe with 0, 490, 499, 500, 502 and 1,000 later unlocks. Four failed before the change and all six passed afterward.
- Kept 499, 500 and 1,000 as regression cases. Each verifies both earlier years, all achievement rows, the unchanged 1,800-minute total, no placement in 2026 and a repeat import.
- All 689 local checks passed including the probe, import, duplicate detection, achievement and history tests on Node 26.15.1 with synthetic data and in-memory HTTP fixtures. The 16 tests combined with #674 also passed. These runs overlap.

```sh
node --test test/import-unlock-dates.test.js
```
