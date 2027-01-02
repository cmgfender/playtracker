# History memory · 1.3.3 review

The older part of a date range used to keep every result row even when the same query on recent play would have exceeded the cache limit. It also copied the two arrays into a third list. Read the two parts in order, keep only complete small sets and release a cursor when the reader stops early.

On Node 26.15.1, both regression cases failed before and passed after, including a second run with 64 MiB V8 old space. 108 local tests passed across stats, cache invalidation, sync, Insights and showcase. Lint and type checks passed. Local HTTP tests used in-memory transport.

## Synthetic library

Use scripts/bench-api.js with 5,000 games and 120,000 requested sessions. The seed produced 6,500 entries, 124,370 sessions and 162,495 achievements. With the same database and --expose-gc, read the yearly game/copy breakdown from Findings for twelve start months, January through December 2018, with no end date. Measure used heap after collection before and after the loop in a fresh process.

| Measurement | Before | After |
| --- | ---: | ---: |
| Rows returned | 321,336 | 321,336 |
| Minutes rounded to the nearest minute | 150,247,728 | 150,247,728 |
| Additional retained heap | 38.10 MiB | 0.18 MiB |
| Peak resident memory for this run | 235 MiB | 186 MiB |
| Elapsed | 988 ms | 1,056 ms |

The savings apply to this workload. Large repeated ranges do more database work. All 60 benchmark endpoints returned 200 for first, changed play, changed settings and warm reads with both regular and 64 MiB old space. Rounded response sizes matched the original. The constrained run peaked at 288 MiB resident including SQLite, native libraries and code. Whole-run peak memory varied substantially with collection timing in normal mode, so this test does not establish a general RSS reduction.
