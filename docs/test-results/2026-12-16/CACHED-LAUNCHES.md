# Cached reports and false streaks

December 16, 2026 · synthetic service histories

## What went wrong

A new set of 300 interrupted histories exposed four regressions. Each history uses three games for 45 days with skipped requests, stale data, missing titles, brief zero counters, clock skew and repeat deliveries.

- **Steam 2103 and 2115.** Two successive credits used one launch. When correcting the first session, the old code kept a window start five minutes after the new end. One 199-minute visit crossed midnight. The revised sync remembers one preceding launch on the same entry when the count lags. Reuse it only if the credit fits before the new launch and there is no conflicting session, observation, other launch or release. The first case recovers 11:29 p.m. to 2:48 a.m. and 4:06 a.m. to 7:37 a.m. A missing or conflicting launch leaves a window without a fabricated start time.
- **Launch-day fallback.** A separate test found that moving a credit earlier could place 174 minutes before this copy was released. When the release and the first report leave room, keep the disputed time within that interval. The 410 minutes now stay on launch day. Stronger personal evidence and edition choices must remain intact.
- **PlayStation 2119 and 2141.** Opening and immediately closing a game added a launch with zero minutes. Later, the engine spread one or two minutes of polling difference onto the idle date. The calculated longest streaks were 16 and 20 days instead of 9 and 12. Allow up to a single three-minute poll when one observed session matches the reported finish. Keep larger remainders or a different finish separate. The checks cover both boundaries.

## Verification

All 167 targeted checks passed on Node 26. All four previously failing histories passed on the changed code and now run in the default stress suite. The tests for a personal note, conflicting launch evidence, no previous start and a repeat reading check the records as well as the total. This change applies during sync. It does not rewrite previously saved estimates.

```sh
node --test test/history-placement.test.js test/session-corrections.test.js test/simulation.test.js
node --test --test-name-pattern='seed (2103|2115|2119|2141)$' test/stress-history.test.js
for i in 2101 2111 2121 2131 2141; do
  STRESS_TZ=America/New_York STRESS_SEEDS="$(seq "$i" "$((i+9))" | paste -sd, -)" node --test test/stress-history.test.js
done
```

## Follow-up on a different set of histories

Steam seed 2155 with live observations exposed a second streak problem. Play ran from 11:59 p.m. through 12:30 a.m. A late launch stamp and a padded closing poll spread 31 minutes over 32. The first day received 0.96875 minutes, which broke a 27-day streak at 23 days.

Keep the last observed finish when all the credited minutes fit the observed span exactly and the Steam launch clock is at most five minutes ahead. Keep the full one-minute streak requirement. This case now records one minute and 30 minutes on the correct dates.

Three of ten focused clock-offset cases failed before the change. All ten now pass along with the original 167 placement, correction and simulation tests. The five interrupted histories also pass and are part of the ordinary suite. Use seeds 2151 through 2200 to replay the additional set with the same command above.
