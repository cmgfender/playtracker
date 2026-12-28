# Preserving older years in a large achievement history

On #689 at f7445458, a fresh restore with 499 newer achievements lost the evidence for 2012. With 500 or more, it put all 1,800 minutes into 2017 despite earlier unlocks in 2012 and 2016. The total itself stayed correct. The query had collected the newest 500 dates before the history calculation discarded dates after tracking started.

Filter against the same tracking boundary the history calculation uses before applying the limit. This only selects evidence for the estimated hours. It keeps every achievement row and preserves a person's own dates.

- Ran an extra probe with 0, 490, 499, 500, 502 and 1,000 later unlocks. Four failed before the change and all six passed afterward.
- Kept 499, 500 and 1,000 as regression cases. Each verifies both earlier years, all achievement rows, the unchanged 1,800-minute total, no placement in 2026 and a repeat import.
- All 689 local checks passed including the probe, import, duplicate detection, achievement and history tests on Node 26.15.1 with synthetic data and in-memory HTTP fixtures. The 16 tests combined with #674 also passed. These runs overlap.

```sh
node --test test/import-unlock-dates.test.js
```

## Moving an imported copy again

Retested on the three additional commits in #689 through 9cbbfbc2. Both branches added cases at the end of the same file. Kept both sets.

On a second JSON export an imported copy no longer had the original account. The export omitted seven Nintendo play dates, a PSN launch count of three and the Steam minutes from the weeks before tracking. The total could be right with the wrong days. The export now includes this evidence on a file copy as well. The regression tests move the data twice and compare the fields and every day.

A second path filled the shared evidence list with recent activity, dropping early unlocks a second time. With 499 newer dates 2012 disappeared, and with 500 all 1,800 minutes landed in 2017. Filter platform dates by the tracking boundary and remove duplicates before filling the list. Tests include an older date at the end of the file, after 499, 500 or 1,000 later dates. They check both years, the total and an unchanged reimport.

- All 19 focused checks passed. Node 26 passed 1,059 checks in 49 files on the updated branch and 594 on a separate combined checkout with the other server fixes. Both passed type checking and the changed files passed lint.
- Node 22.24.0 and Node 24.24.0 each passed 165 checks including the transfers and assumed hours. These counts overlap. HTTP used in-memory streams. All libraries were synthetic.
