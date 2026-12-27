# Secret trophies

December 27, 2026 · Vestigo server · [roadmap #580](https://github.com/cmgfender/playtracker/issues/580)

Open Trophies → Trophy case → Secret trophies. Each face-down card gives a riddle on the first press, a clearer clue on the second and turns back over on the third. Shuffle moves unseen cards to the front. A discovery tells the story of the first qualifying event and links to the games behind it.

## History rules

- A recorded session gives a play day. An uncertain window counts only when the entire interval belongs to one day. Clock clues require exact start and end times consistent with the recorded duration. A session ending exactly at midnight stays on the previous day.
- Finishes use full start, beaten or completion dates as appropriate. Partial dates, future endings and estimated play never supply a missing day.
- Each discovery counts once per library. Copies of the same game count once toward daily variety. Hidden games, excluded copies and inferred play are left out. The page recalculates after corrections and never writes to the library.
- The collection has its own count. Existing medal totals and platform achievements stay the same.

## Verification

All 20 conditions are exercised in 10 tests, repeated in America/New_York and Pacific/Auckland. Cases include date-only play, windows spanning two days, an end just in the future, multiple copies, a late correction, and a game hidden and restored. Browser checks include the clue cycle, all cards reachable, keyboard focus, narrow layout, large text, long titles, game links, missing-server support and retry.

The changes and #581 applied cleanly together on the exact #578 candidate at 6110772. 248 selected server checks and 43 browser checks passed there with zero skips. These include existing milestones, accessibility, offline ownership, prices and display settings. Visual review used synthetic libraries with desktop and phone layouts. Requests used in-memory HTTP on a local Mac. Native devices and live accounts were outside this run.
