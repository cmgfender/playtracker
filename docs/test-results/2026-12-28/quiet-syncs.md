# Account history after cleanup

Follow-up to #668 at 748c2ed0. Checked on Node 26.15.1 with synthetic libraries.

- Twelve accounts with 600 old hourly readings each lost 6,000 in one turn. The cleanup now shares a 500-row allowance across all accounts for the hourly readings, alongside the existing 500-row sync limit. Repeated calls removed every expired row and kept the current hour for each account.
- Fifty starts cut off by restarts pushed the last real sign-in rejection out of the retained history. Cleanup erased the sign-in warning even though no later request had succeeded. The same last completed answer used by the account screen now survives. Unfinished attempts no longer displace the recent finished history either.

Both new regression tests failed before the change. All seven cleanup tests passed after the change. A combined check with the index, restore, first-report, tracker and moved-session changes passed 80 checks, including a restore with 1,001 forecasts and two changes to backup data after preview that correctly required another preview. Runs overlap. The combined local checks used in-memory loopback streams.

```sh
node --test test/sync-history-trim.test.js
```
