# Large libraries and automatic imports

December 20, 2026 · Compared with Vestigo 1.0.11 · Synthetic libraries only

## Merged with 1.0.16

1.0.16 already answers other requests between the parts of a cold showcase, and puts the reply together in one go. That version is kept and the one described below was dropped. The memory, schedule and clock changes are unchanged.

- 65 of 67 replies on a library with 2,500 games are identical to 1.0.16. `/system` and `/accounts` differ only in process figures and per-run account versions.
- With 5,000 games and a 64 MiB old generation, 1.0.16 runs out of memory. This branch answers all 60 routes cold and warm, with a peak of 283 MiB resident.

## What broke and what changed

- A first TV showcase could exhaust a 64 MiB old generation in a library with 5,000 games. Read history incrementally, group days by copy, retain compact totals and release monthly details as soon as their game is complete. The first date for an older edition stays separate from the first date for the release on the page.
- A cold showcase held up unrelated requests. The server now gives other requests time between calculations. An edit during that work discards the partial response and starts one uninterrupted pass. A regression changes a title during the first read and compares the result with a fresh read.
- Manual only allowed a queued import, live poll and cover lookup. Check both the default and account schedules before starting automatic work, including after a restart. Keep the list of deferred games. Explicit imports still work, as do reports sent by a connected source.
- Linking an account already marked as paused started an import. Wait for the user to resume it.
- A 90-day backward clock correction could stall checks and keep a stale live badge. An old poll could also put the start of a new sitting 64,800 minutes in the future. Discard future poll times when estimating a start, keep the old and new sittings separate and resume polling.
- A future failure could prevent a retry or double the next delay. Start a fresh retry window. A rate-limit deadline beyond the server's maximum wait is reset to a full 61 minutes once and saved across restarts. Ordinary limits still apply.

## Checks

- A 5,000-game library with 6,500 copies, 124,370 sessions and 162,495 achievements completed all 60 routes twice, cold and warm, under the same 64 MiB old-generation limit.
- In a single-core ARM64 Linux guest the original build ran out of heap while preparing the showcase. The revised server returned all eight responses under a 256 MiB process-group limit, including two showcase reads and a health check. The guest had 768 MiB in total. These figures do not establish a minimum supported system size.
- In three runs with 2,500 games a concurrent health check completed before the showcase in all three revised runs and none of the original runs. The median longest pause fell from 1,283 ms to 472 ms.
- Across 160 clock changes and playtime reports for Steam, PlayStation, Xbox and Nintendo, the session minutes added up to each game's final total and no session window ran backwards.
- The six schedule tests cover default and per-account overrides, pausing, manual import, retry, live sessions and restart during a quota pause. The clock regression checks all six automatic schedules.

## Repeat the checks

Run from the server directory with a temporary folder on a local disk.

```sh
node scripts/check-small-server.js
node --test test/manual-schedule.test.js test/service-connections.test.js test/perf.test.js
WILD_N=32 node --test test/suite/timing-wild.test.js
```

The first check creates a temporary library and removes it on exit. The 64 MiB limit applies only to the old generation. Native allocations, database pages and other process memory are additional. The check prints peak resident memory separately.
