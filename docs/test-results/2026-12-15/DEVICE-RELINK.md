# On This iPhone — disconnect and return, December 15

Apple-device library API running in-process against temporary SQLite databases. No Vestigo server, real user, provider credentials or live provider calls. Reproduce with Node 26 by running `node --test test/account-lifecycle.test.js`.

| Reproduction | Before | Change |
| --- | --- | --- |
| Rename, rename and favorite, choose an IGDB match, or reconnect another release first | 16 failed across Steam, Xbox, PSN and Nintendo | Retain a hand-edited game with its public product IDs, match those IDs before a name and keep other products separate. |
| Add a session by hand, rename and reconnect | Four failures remaining after the first fix | Preserve the catalog reference on the existing manual entry without changing its minutes or note. |
| Correct a disconnected Xbox GoldenEye to N64, then reconnect Xbox | The stale reference put the Xbox hours on N64 | An explicit console change clears the old association. |
| Import separate listings on the same account | My initial change incorrectly separated one GTA III edition and the PS4/PS5 counters of The Last of Us Part II in the full suite | Preserve both independent counters in the same game when there is no conflicting release evidence. Different PlayStation concept IDs, an explicitly selected copy or an existing release link can keep identically named releases apart. |

The initial 72 targeted checks missed two grouping regressions in the [larger run](https://github.com/cmgfender/playtracker/actions/runs/49697931343). Added two concept cases and corrected the listing tests to verify both individual counters and their sum. Repeat reports, deletion, already-paused accounts, late responses, private settings and the prior account tests are included. The data retained on a manual entry excludes account identity and credentials. A previously removed game without a stored product ID cannot be retroactively recovered by this change.

The preceding small-screen run on b02434b1 passed 3,270 tests with one skipped including all six new on-device status and editing checks. See [CI](https://github.com/cmgfender/playtracker/actions/runs/49695757403). This is simulated behavior, not evidence of physical iOS scheduling.
