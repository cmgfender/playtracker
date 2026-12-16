# Coming back after several missed checks

December 16, 2026 · server and shared phone interface · synthetic reports

## Reproduced problems and fixes

- With old sync records removed, two reports for one game became a single question for 255 minutes. Group by entry, sync and original report timestamp. The 75-minute report can be dismissed without changing the separate 180-minute one.
- A preview still saved after a copy changed. Bind each opaque review key to the selected rows, copy, account, title and available dates. Revalidate on preview, keep and save. Excluded copies stay out of the queue. A review left open from a previous version must be reopened. Clients should obtain a fresh key from the list.
- Steam could offer May 7 for a copy released on May 10. The editor now checks release evidence for that specific copy, including the Steam store date. An explicit original edition takes priority.
- Automatic sync could allocate 85 minutes on March 9 for a March 13 or 14 release. Limit the initial estimate as well as the available dates when the elapsed time and real launch support the release. Preserve conflicting historical evidence. Existing records are not rewritten on upgrade.
- A blank, negative or fractional amount could turn into zero or a rounded duration. Both preview and save require whole, nonnegative numeric minutes. Reject requests to keep the estimate and replace dates at the same time.
- The editor for long absences had raw minute fields and always recomputed every week. Enter hours and minutes, choose which date receives the rest or use **All here**. The final group balances by default. Weekly edits retain the day pattern of each untouched week. Changed weeks still use estimates on the days within that week.

## Checks

Four API reproductions failed before the fix. Four initial placement cases failed with and without a reported last launch. Two controls protected older editions. All 156 checks in `test/session-corrections.test.js`, `test/history-placement.test.js` and `test/simulation.test.js` passed on Node 26 after the changes. They include a corrected sibling, stale and legacy keys, malformed input, Undo and prior daily cases.

Small-phone Chromium regressions in `test/suite/ui-e2e-phone-save.test.js` open a three-day and a fifteen-day report in both interface modes. They check the submitted amounts in SQLite, including separate one-hour plays on days 1 and 7 of a week that was left alone. The local Mac refused HTTP listeners, so HTTP and browser cases run in Linux CI. These tests do not exercise a physical iPhone or its background scheduler.
