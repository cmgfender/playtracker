# Library and import review follow-up

22 December 2026 · [Library review](https://github.com/cmgfender/playtracker/pull/287) and [import review](https://github.com/cmgfender/playtracker/pull/288)

The first Node 22 and 24 runs on both drafts found the same five failures. The earlier local selection had missed them.

| Failure | Fix and check |
| --- | --- |
| The sample suggestion check extracted part of a template that now depends on the account notice flag. | Exercise the shipped panel function. Confirm that sample suggestions have no warning marker, regular suggestions show the count, a single account alert stays visible and multiple account alerts open together. |
| A 5,000-game report expected success while the account was paused. | Verify HTTP 409 and unchanged hours first. Resume through the account endpoint. The report then adds exactly 1,000 minutes to the correct 100 games. The original timing limit still applies. |
| The release history link used a text arrow. | Use the same external link icon as other System links. |
| Backlog guidance contained a text arrow, and five styles used weights outside the app’s type scale. | Describe the two controls directly and use the standard weights. Both original markup checks pass without exceptions. |
| The TV clock test expected four calendar minutes from a two-minute estimate split over four days. | Require the calendar to match the report, with two one-minute allocations and 83 minutes overall. Keep the separate assertions for timed play, untimed play and the weekday grid. |

Local verification included 46 sample, account, chart and release checks, 15 large database checks with 20,000 games and 200,000 sessions, and 10 browser and asset checks for Home and the interface. All passed, including the report timing, export and backup checks. A first attempt at the export tests needed reference handling in the local in-memory HTTP fixture. The request handler and export tests were unchanged. Local lint and type checks passed. These focused sets overlap earlier runs.
