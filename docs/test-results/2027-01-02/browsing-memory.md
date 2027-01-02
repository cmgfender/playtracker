# Memory while browsing a large library

A user can go from the dashboard to the TV showcase, open a game and look at a previous year without editing anything. The original benchmark wrote a setting before each route, which evicted many of the answers these pages usually keep together.

On Node 26.15.1 with 64 MiB of V8 old space, main at 97de4dfa ran out of heap during the second showcase request. With the earlier history, upload and title changes, opening game 2 after the showcase could also exhaust the heap. Treating game detail as a large read alone still left too little space to build Legends. An intermediate revision reached the sixth round before failing while preparing secret trophies.

## Changes

- Give game detail and yearly stats the same headroom as other library-wide calculations on constrained servers. Keep more space free for other responses only when the library is large relative to the heap.
- On those small servers prepare Legends before the other TV summaries, release its temporary tables, and compute secret trophies before loading the series index. Keep the existing order on ordinary servers.
- Add an optional browsing workload with one play update per round and no settings writes between pages. Use a disposable seed only. This benchmark updates its database.

## Repeat locally

Run these commands at the repository root. The 64 MiB limit applies to V8 old space. It does not cap the process, SQLite or the operating system.

```sh
bench_dir="$(mktemp -d)"
export BENCH_DB="$bench_dir/library.db"
node scripts/bench-api.js 5000 120000 --seed-only --direct
node --max-old-space-size=64 --max-semi-space-size=1 --expose-gc scripts/bench-api.js 5000 120000 --direct --browse
```

## Verification

The new game-detail eviction assertion failed on main. All three selected small-server cases and 225 related game story, stats, showcase, series and cache cases passed. HTTP fixtures used an in-memory transport. The browsing workload called the request handler directly.

A separate comparison checked 60 routes after four kinds of read on both standard and constrained heaps with the other three memory changes. All 480 responses matched main after validating and replacing process-specific account version tokens, memory readings, process IDs, uptime and fixture paths. The comparisons use synthetic libraries and a fixed clock.

All ten rounds completed in each configuration. Figures are end-of-round samples. The resident figure includes native memory and the runtime.

| Build | Games | Old space | Reads | Heap used at end | Resident at end |
| --- | ---: | ---: | ---: | ---: | ---: |
| This change | 5,000 | 64 MiB | 600 | 44.1 MiB | 211.4 MiB |
| Together with #822, #823 and #824 | 5,000 | 64 MiB | 600 | 43.9 MiB | 215.2 MiB |
| This change | 1,000 | 57 MiB | 600 | 45.2 MiB | 170.0 MiB |

These results do not establish a minimum container size. Clearing working data can increase database reads under pressure.
