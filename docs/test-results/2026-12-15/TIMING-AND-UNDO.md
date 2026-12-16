# Long sessions and correcting history

December 15, 2026. Synthetic tests on local SQLite and the server request handler.

## Findings and changes

- A very long game spanning a report could be assigned to the later day, which then exceeded 24 hours of play. Reproduced with Steam in Pacific/Chatham seed 124 and Steam and PlayStation in Asia/Tokyo seed 142. Use the earlier launch observed by Steam or PlayStation’s single launch count and reported end to place long sessions across the report boundary. No change to lifetime minutes.
- The interface printed precise-looking times for a session inferred from a change in platform hours. Mark it with ≈ and explain the uncertainty in the editor. A corrected time replaces that estimate. Changing only a note keeps it estimated.
- A server browser test missed Redo after editing a remembered win. Undo positioning depended on the review grid, which disappears between renders. Anchor the desktop notification to the review route and limit each action to one activation. A browser check holds the next response and compares the button position across the refresh. The original timeout alone cannot identify which step lost the click.
- After a Redo, the next action was still called Redo. Preserve the existing journal kind and have the server identify the next action in both the immediate receipt and Recent fixes. The new test alternates ten times through five restarts and checks that the same game still has 90 minutes.

## Evidence and limits

Seven focused placement tests passed. The original three overfull-day cases passed without changing the checks. Another 90 tests passed including a 4,000-game invariant check. The combined save and reversal run passed 23 tests. All 254 related correction, history and session tests passed on an in-process request transport. Normal browser and HTTP verification runs in CI.

Steam can report several sessions as one increase and only the last launch without live presence. In 701 synthetic daily histories with seeds 0 through 700 in UTC, nine exceeded the 12% wrong-day target. Seed 138 missed 14% of the minutes by day despite correct lifetime hours. Splitting more overnight sessions increased the overall mean error from 3.47% to 6.27%. A second approach based on the next check increased it to 4.28%. Neither was shipped. The estimate and its editor make the uncertainty visible. Day-level precision for those histories remains open.

Repeat with STRESS_SEED=124 STRESS_TZ=Pacific/Chatham or STRESS_SEED=142 STRESS_TZ=Asia/Tokyo and `node --test test/stress-history.test.js`. To inspect the unresolved estimate run `TZ=UTC SIM_SEEDS=138 SIM_DAYS=1 node --test --test-name-pattern='steam · daily · no presence' test/simulation.test.js`.
