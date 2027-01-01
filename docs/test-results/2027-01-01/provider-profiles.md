# Provider identity and repeated reports

January 1, 2027 · synthetic accounts

| Check | What went wrong | Correction |
| --- | --- | --- |
| Steam profile and active game | The first player was used even when the request named someone else. This could also supply the wrong account creation date. | Choose exactly one matching Steam ID. Skip ambiguous replies. A single legacy summary without an ID is still supported. |
| Xbox library | A differently capitalized profile ID could be missed. The signed-in player was also ambiguous when more than one person was listed for the same title history. | Check alternate ID fields for agreement. Require one owner for a title list. Stop before importing any other player's title. |
| Xbox active game | A contradictory response could mark the current player offline. | Match one row to the saved profile. An unconfirmed reply leaves the existing session alone. Check the next valid poll retains the original start on both server and phone engines. |
| PlayStation active game | The reply could explicitly identify another account. | Ignore that observation. Retain replies from the linked profile and legacy replies without an identifier. |
| Switch and Switch 2 | A missing row could invalidate a complete duplicate from the same console. | Resolve each console independently. A readable row supersedes a missing duplicate in either order. Keep a partial flag if another console is still missing. |

The Steam connection fixture requested one account and returned a different ID. The fixture now echoes the requested ID. The dedicated negative cases still return different IDs and must be rejected.

The branch was checked apart from the separate Nintendo session changes in #809. Node 26.15.1 passed 1,045 provider, connection, sync and timing checks across 53 files with no failures, skips or cancellations. These include 13 targeted parser and profile cases and 28 Xbox library checks using the server and iPhone engine adapters. No physical phone or real account was used. The HTTP adapter passed synthetic requests to local handlers in memory.

Run the focused tests with `node --test test/provider-playtime-inputs.test.js test/xbox-library-safety.test.js test/providers.test.js`.
