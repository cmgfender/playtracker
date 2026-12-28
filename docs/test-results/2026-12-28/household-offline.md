# Switching a saved solo browser to Households

December 28, 2026 · Server · #636 at `8add7263`

An existing tab may first learn about a Household through a game, summary or logout response. Previously the browser retired the solo cache only on the status and Household routes. A simulated restart offline then returned both a signed-in status and the previous player's game. A marked non-JSON error could even return the saved game in place of the live error.

The service worker now retires the saved session and its API responses on the first marked reply it handles, before considering an offline fallback. It also invalidates pending solo reads. A new live solo sign-in can still save a fresh library. No server records change.

## Local results

| Check | Result |
| --- | --- |
| Original worker with the six new checks | 36 passed and all 6 new cases failed |
| Updated worker | 42 passed, 0 skipped |
| Together with Household and startup checks including #726 | 110 passed, 0 skipped |
| Lint of both changed JavaScript files | Passed |

The cases cover a rejected game read, a successful summary, logout, JSON and plain-text errors, late status and game replies, restart and a new solo session. These are synthetic worker tests with persistent cache fixtures. The combined run used in-process HTTP streams. A real browser and a live installation were outside this run.
