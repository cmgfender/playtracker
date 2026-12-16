# Steam daily reads and overnight play

December 16, 2026 · Node 26 · synthetic data only

## Bugs and fixes

- A daily reading gave all the minutes to the last launch even when that placed most of an evening on the next day. Check the available time and recent start times for the same Steam account. Keep the last launch. An earlier share remains an untimed estimate. A repeated late start can protect the next visit before a reliable median exists.
- The earlier estimate could cross a known release date. Check the specific copy and its Steam store history. Leave observed time, offline increases and other platforms out of this heuristic.
- A game still running during a check could finish before the next successful sync yet receive minutes on a later, idle day. Use the repeated launch and the duration when they explain the delayed credit.
- Two separate launches almost a day apart could turn into one seven-hour session. Reserve time for both only if both fit, allowing the first to cross the earlier check. Limit the last visit to a typical length when more sessions could be hidden.
- A player who remembered the day had to invent a clock time. Open the session in Sessions and use **Choose days without times**. Select one date or enter minutes for the first and see the balance on the second. The two dates use the library calendar. Preview the whole report, keep the total, store only dates and offer Undo in Recent fixes.
- The first correction implementation could move the note to the earlier day. Keep it with its date when possible and once on the remaining date otherwise. Protect two separately annotated visits, older day answers, different devices, presence links and exact times. Reject stale previews, including changes to the other row. Keep confirmed dates separate in the list.

- After a day correction the clock was intentionally blank. A later five-hour increase could reuse the old launch for three of the new hours. The sync now checks the original Steam report timestamp, including its one-minute reporting lag. The marker survives a later clock edit. Regression cases cover 300 and 442 additional minutes and three earlier allocations.

## Verification

Compared with 2240e530 on the same synthetic reports. The 4,801 histories cover 13,307,991 play minutes.

| Seeds | Histories | Mean before | Mean after | Worst before | Worst after | Failures before | Failures after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0–1800 | 1,801 | 3.45% | 2.08% | 16.13% | 11.14% | 24 | 0 |
| 3001–4000 | 1,000 | 3.30% | 1.97% | 14.78% | 10.23% | 11 | 0 |
| 6001–7000 | 1,000 | 3.19% | 1.90% | 22.24% | 11.84% | 16 | 0 |
| 9001–10000 | 1,000 | 3.35% | 1.99% | 16.06% | 11.34% | 12 | 0 |
| All | 4,801 | 3.34% | 2.00% | 22.24% | 11.84% | 63 | 0 |

At the simulator’s displayed precision, 2,855 improved, 1,346 were unchanged and 600 got worse. The largest increase was 4.22 percentage points. The median fell from 2.82% to 1.57%. The three targeted test files passed 140 checks, including negative controls, release-day behavior, stale edits, previews, note retention and Undo.

The original simulator compares the daily totals with the true local calendar days. The error is half the sum of absolute daily differences divided by all minutes. The table averages the printed rates equally across histories. The original limit is strictly below 12% per history. Lifetime minutes, pinned starts and the existing comparison rules are unchanged.

For reproduction, run the following on the parent and on this revision. Batches bound in-memory databases. The default CI set also includes 12 problem histories now.

```bash
for range in '0 1700 UTC' '1701 1800 America/New_York' '3001 4000 UTC' '6001 7000 UTC' '9001 10000 UTC'; do
  read -r lo hi zone <<<"$range"
  for ((i=lo; i<=hi; i+=65)); do
    end=$(( i+64 < hi ? i+64 : hi ))
    TZ="$zone" SIM_REPORT=1 SIM_SEEDS="$(seq "$i" "$end" | paste -sd, -)" \
      node --test --test-name-pattern='steam · daily · no presence' test/simulation.test.js
  done
done
node --test test/history-placement.test.js test/session-corrections.test.js test/simulation.test.js
```

## Limits

The simulator favors evening play and a 4 a.m. check. These are regression results after investigating outliers, not a promise about unseen libraries. A separate check of 11 fixed routines exposed a cold-start tradeoff. A first long visit near midnight can look like two visits. Repeating the start protects subsequent nights, but the initial estimate may still need correction.

A single total and a last launch cannot identify every sitting. For example, both a single 180-minute session from 12:05 a.m. and 120 minutes before midnight plus 60 minutes from 12:05 a.m. give the same counter and launch at 4 a.m. The account total is preserved in both. Live observations give stronger evidence.

Existing reports are not rewritten by an upgrade. Date correction applies to eligible 20–28 hour synced Steam reports covering two dates. It does not invent dates for pre-tracking lifetime hours. Corrected days have no hourly breakdown unless the player later supplies actual times.
