# Switching a saved solo browser or phone to Households

December 28, 2026 · Server · #636 at `f5a425bb`

The Household branch now clears offline access during setup and live status checks. An open tab or connected phone can learn about a Household through an ordinary game, summary or logout reply before its next status check. That path could return the previous solo player's game when the connection dropped. A marked non-JSON error could even return the saved game in place of the live error.

The service worker now retires the saved solo session on any marked reply it handles, before considering offline fallback. It keeps the live-only guard, tries to overwrite a session it cannot delete and gives a subsequent solo session a new label. The connected phone also retires the previous storage label on the first marked library response and ignores an earlier solo status that arrives late.

## Local results

| Check | Result |
| --- | --- |
| Initial six browser cases against the earlier branch | All six reproduced the problem |
| Updated parent with the expanded browser and phone checks | 81 passed and all 10 new cases failed |
| Updated worker, startup and Household checks with fixes | 114 passed, 0 failed, 0 skipped |
| Lint of all four changed JavaScript files | Passed |

The cases cover a rejected game read, summary, logout, JSON and plain-text errors, failed cache deletion, late replies, restart and a new solo session. These checks exercised the page and service worker with synthetic browser storage, in-process HTTP streams and disposable libraries on Node 26.15.1. No live server was touched. A real browser, device and persistent storage failure across an OS restart remain separate checks.
