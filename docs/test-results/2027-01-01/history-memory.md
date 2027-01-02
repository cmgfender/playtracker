# History memory · 1.3.3 review

The older part of a date range used to keep every result row even when the same query on recent play would have exceeded the cache limit. It also copied the two arrays into a third list. Read the two parts in order, keep only complete small sets and release a cursor when the reader stops early.

A first limit of 2,500 rows made the server repeatedly read commonly used summaries. Median memory after a 60-route sweep rose from 349 to 382 MiB. Keep ranges under 5,000 rows and evict the oldest summaries when their combined size would exceed 20,000 rows per generation. Constrained servers keep at most 500 rows per range and 2,000 in total per generation.

On Node 26.15.1 the first two tests caught the original problem. A third test caught the extra reads with the first limit. All three passed with regular and 64 MiB V8 old space. 109 local tests passed across stats, cache invalidation, sync, Insights and showcase. Lint and type checks passed. Local HTTP tests used in-memory transport.

## Synthetic library

Use scripts/bench-api.js with 5,000 games and 120,000 requested sessions. The seed produced 6,500 entries, 124,370 sessions and 162,495 achievements. With the same database and --expose-gc, read the yearly game/copy breakdown from Findings for twelve start months, January through December 2018, with no end date. Measure used heap after collection before and after the loop in a fresh process.

| Measurement | Before | After |
| --- | ---: | ---: |
| Rows returned | 321,336 | 321,336 |
| Minutes rounded to the nearest minute | 150,247,728 | 150,247,728 |
| Additional retained heap | 38.10 MiB | 0.71 MiB |
| Peak resident memory for this run | 235 MiB | 186 MiB |
| Elapsed | 988 ms | 997 ms |

The savings apply to this workload. Large repeated ranges require fresh database work.

## Server sweep

Compare main at 97de4dfa with the combined history, upload and title cache changes. Use the same seed for each run. All 60 benchmark routes returned 200 for the first read, changed play, changed settings and warm reads. Rounded response sizes matched. Exercise idle collection, wait 100 ms and sample the process. The figures below are medians of three fresh processes for each setting. The constrained configuration used 64 MiB old space and 1 MiB semi-space.

| Resident memory | Main | Combined |
| --- | ---: | ---: |
| Regular after cleanup | 348.7 MiB | 343.2 MiB |
| Regular peak | 691.1 MiB | 679.9 MiB |
| Constrained after cleanup | 198.8 MiB | 199.3 MiB |
| Constrained peak | 221.0 MiB | 223.5 MiB |

Collection timing and other work on the machine affect these numbers. The constrained run used slightly more resident memory and the aggregate warm read took 6.30 seconds versus 6.11 seconds. The range experiment establishes a specific reduction in retained heap. The sweep does not establish a general reduction in process memory.
