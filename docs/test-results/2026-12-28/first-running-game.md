# The first total arrives while playing

On #647 at 1d22d51, an initial total after an hour of a 90-minute game left only 30 minutes in the actual session. The missing hour had gone to old history, even in a new library. Four custom tracker cases and one Xbox case failed before the change.

The first report now credits a live session only when the platform counts play in progress. The time credited ends at the earlier of the last sighting and the end of the report window. The presence stays open so later minutes continue the same sitting. A backfill, older last-played evidence, Steam and delayed PlayStation readings leave current play alone.

- 16 tests passed in `test/first-report-watched-play.test.js`.
- 89 focused cases passed against a combined checkout with the tracker reconciliation, moved session, restore, unlink and cleanup changes.
- 180 additional combinations passed with three starting balances, five session lengths, four first-report times and three edits, including leaving the time alone. Totals, the split between history and tracked play, and notes were checked.

Counts overlap. These checks used Node 26.15.1, simulated clocks and isolated in-memory HTTP streams. They made no calls to real accounts.

```sh
node --test test/first-report-watched-play.test.js
```
