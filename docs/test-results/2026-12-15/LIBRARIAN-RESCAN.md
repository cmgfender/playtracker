# Librarian release review · December 15

Production is on hold. All examples here use isolated libraries. No saved history migrates automatically.

| Reproduction | What was wrong | Correction and verification |
| --- | --- | --- |
| Beat Melee on GameCube in its release year with ten hours | Chart included January through November. | Resolve launch on the selected hardware. Check the earliest play day, 600 minutes, year-only finish and Undo. |
| Already own GoldenEye on Xbox, add it on Nintendo 64 | Matching by title hid the N64 game. | Show the Xbox copy and offer a separate N64 copy. Suppress a second N64 addition. Check independent totals, duplicate suggestions and Undo. |
| Record an original on the page of a remaster | The saved original was an object and some paths only recognized a string. The game-wide release was also compared to unrelated platforms. | Check each copy and achievement against applicable evidence. Exclude originals from the matched edition’s date and first-play suggestions. |
| Review a library of 201 games | A long list made it hard to choose a subset. | Search and filter by system, year and available evidence. Sort and select one page at a time. Changing scope clears selection. Check twelve changes and an exact Undo. |
| Repair a previous whole-year estimate | No safe path to correct the start without editing a play by hand. | Verify a full-year manual interval and a scoped launch day. Preview, reject stale edits, keep minutes and support Undo. |
| Unknown launch day, or hours with no year | A guessed January date looks like real history. | Retain the year and total without inventing a daily breakdown. |
| Enter a date without a time | UTC parsing could shift the day west of Greenwich. | Read date-only inputs on the local calendar and reject impossible dates. |
| Browse on a narrow phone | Filter controls and an inactive footer obscured the first game. | Keep search visible, expand filters on demand and show actions only with a selection. |

## Evidence

- The original targeted suite passed 27 tests. Six new server and iOS-mode reproductions failed before the fixes and passed after them.
- The expanded local Node run passed 177 tests with zero skips, covering history, separate releases, imports, Checkup, IGDB fixtures, Librarian and playthroughs. One test expectation was extended to include its new platform label.
- Browser coverage in `test/suite/ui-e2e-librarian-scenarios.test.js` exercises both runtimes. See the pull request for the current CI result. Browser emulation does not establish physical iPhone behavior.
