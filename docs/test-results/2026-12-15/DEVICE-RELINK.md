# On This iPhone — disconnect and return, December 15

Apple-device library API running in-process against temporary SQLite databases. No Vestigo server, real user, provider credentials or live provider calls. Reproduce with Node 26 by running `node --test test/account-lifecycle.test.js`.

| Reproduction | Before | Change |
| --- | --- | --- |
| Rename, rename and favorite, choose an IGDB match, or reconnect another release first | 16 failed across Steam, Xbox, PSN and Nintendo | Retain a hand-edited game with its public product IDs, match those IDs before a name and keep other products separate. |
| Add a session by hand, rename and reconnect | Four failures remaining after the first fix | Preserve the catalog reference on the existing manual entry without changing its minutes or note. |
| Correct a disconnected Xbox GoldenEye to N64, then reconnect Xbox | The stale reference put the Xbox hours on N64 | An explicit console change clears the old association. |
| Import two distinct products with identical titles on a single account | Four collapsed libraries | A title alone cannot group two IDs from that account. Provider grouping still takes precedence over title matching. |

Final targeted result was 72 passed, zero failures. Repeat reports, deletion, already-paused accounts, late responses, private settings and the prior account tests are included. The data retained on a manual entry excludes account identity and credentials. A previously removed game without a stored product ID cannot be retroactively recovered by this change.

The preceding small-screen run on b02434b1 passed 3,270 tests with one skipped including all six new on-device status and editing checks. See [CI](https://github.com/cmgfender/playtracker/actions/runs/49695757403). This is simulated behavior, not evidence of physical iOS scheduling.
