# Nintendo history and late reports

January 1, 2027 · synthetic libraries · Node 26.15.1

| Scenario | Reproduction and expected result |
| --- | --- |
| Several days arrive ahead of the lifetime counter | With 300 minutes saved, a 60-minute day and a 50-minute day arrived before a total of 410. The earlier build put 110 on the second day. Compare against the last credited days until the total moves. Repeating the response must add nothing. |
| Missing dates or another partial response in between | Remember the last comparison date when no daily list is available. Keep the first day separate even when the original last-played stamp is absent. A later correction can still increase one day. |
| Two consoles, one missing on first import | A partial 30-minute import followed by 330 minutes created sessions from old time. Count the recovered 300 in history. If the new total is 375 and a new evening accounts for 45, the expected result is 330 historical and 45 tracked. |
| Unknown last play | A sync timestamp can bound earlier history. It cannot establish when a person last played. Verify the saved evidence as well as the total. |
| Repeats and edits | Keep an unchanged complete total as a valid starting point. Preserve moved sessions, ignore unsupported day revisions and count the next new session once. |

All 17 late-report cases passed separately under America/New_York, Pacific/Auckland and UTC. The wider local check passed 119 tests across Nintendo reports, provider readings, integration and sync behavior with zero skips. The tests used in-memory SQLite libraries and simulated HTTP responses. No real service was contacted.

Run the focused cases with `node --test test/nintendo-late-upload.test.js`. The change applies on future reads. It does not rewrite sessions already saved by older releases.
