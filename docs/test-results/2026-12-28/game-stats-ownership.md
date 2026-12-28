# Player and title checks for game stats

December 28, 2026 · Server · #721 at `947add6d`

## Findings and fixes

- A synthetic reply for a different Steam account replaced 55 kills with 88. Reject conflicting player or game IDs before requesting stat names. Compare IDs as strings to preserve the last digit of long account IDs.
- Xbox replies can name a player or title in the reply, a group, a list or an individual value. Reject conflicting branches, keep valid siblings and let a wrong-player reply retry. Previously the last successful read time could advance while the right numbers were still missing.
- A copy could be paused, excluded or removed while a request waited. Check that the copy still belongs to the active account before sending and before saving. Recheck Xbox’s reserve for playtime after the wait.
- A reconnect or a library restore could leave a new page waiting on an obsolete read. Remember which account and library queued each request. Retire obsolete work without letting its cleanup remove a newer request.

## Results

| Local check | Result |
| --- | --- |
| Original code with the expanded game stats file | 12 passed, all 17 new cases failed |
| Updated game stats file | 29 passed |
| Account changes, reconnects, outages, Xbox, achievements and sync, including the 29 | 527 passed, 0 failed, 0 skipped |
| Lint and type checking | Passed |

The Steam success fixture previously used a different player ID from the account in the test. It now uses the matching ID and separate tests cover mismatches. These checks used synthetic provider replies, isolated databases and in-process HTTP streams on Node 26.15.1. No live account was queried. The changes affect game statistics only. Saved playtime and achievement records are unchanged.
