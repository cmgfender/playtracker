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

## Follow-up scenarios

- A 700-hour Melee estimate fit into a window of less than 700 hours. Both runtimes now reject it before saving and explain how to keep a lifetime total. A repair cannot force too many hours into a shortened interval.
- Missing dates could produce an exact day on Checkup even for a year-only memory. Show the supplied precision on the evidence strip and keep an undated launch year available for a start-date suggestion.
- A built-in game already on the chosen system could disappear behind an empty result. Search now links to the existing game’s editing tools. Existing copies on other systems are labeled separately.
- Changing a search in Library review retained invisible selections. Changing the query now clears the selection. Checkup also clears its stale game links immediately on typing.
- Review used to require backing out and hunting for the selected game. Each preview now has an Edit button, an estimated play window and a twelve-month strip when dates are known.
- A prior launch-year estimate was hard to find again. Eligible games now have a shortcut on the Librarian home page and in Library review. Preview shows what stays unchanged.
- The combined local run passed 203 checks with no skips. A further 44 checks covering the shortcut and related logic passed. These suites overlap.
- The first local engine staging directory lacked PlayRequest.swift. With the source fixture restored all 51 existing engine tests passed. The first CI lint job found an unused import in Checkup. It was removed.
- Manual browser review at 390 and 320 pixels included selection, a GameCube filter, an Xbox/N64 preview, a December-only ten-hour Melee preview and editing a selection. Browser tests use isolated data.
- The first full browser run found three stale selectors. The first-visit case now selects Release year by its exact name. Both platform flows use the accessible combobox role. The expected dates, counts and database checks remain in place.
- A single finding no longer comes with a search box, a bulk checkbox and a page selector. The date repair shows both ranges and the preserved total. A manual apply and Undo restored the original finding in a synthetic library.
- Saving all 299 built-in picks together exposed four reappearing copies across Game Boy, Atari 2600 and arcade. The shared system parser now understands all labels the app writes, including nested parentheses. Entire-catalog preview, save, reopen and Undo left zero residual suggestions in both runtimes. Ten additional runs passed in Los Angeles, Kiritimati, Berlin, Kolkata and UTC.
- The compact selection bar could obscure a date at 320 pixels. The chosen row now scrolls just enough to show it above the bar. Single matches omit the page selector.
- The paired iPhone engine run passed 52 tests including persistence and Undo for both example games. These remain synthetic checks.
- The [IGDB release-date format](https://api-docs.igdb.com/#release-date) for a full day uses YYYYMMMMDD. The initial parser missed this format and could trust an unqualified timestamp. Both new fixtures failed before the correction. The expanded 37-test release and discovery run passed afterward. Exact calendar days work, and partial or missing precision remains year-only.
- The shelf could hide originals when Nintendo supplied a device code or PSN supplied a category. Fresh synthetic Nintendo and PlayStation copies reproduced the problem on server and iOS. Reused the Legends console resolver and shared the resulting labels with Checkup. An ambiguous network stays labeled as such. Tests also cover Xbox lists, PC and mixed Nintendo devices.
- Searching only for an owned game showed “0 games” beside its result. It now counts owned matches explicitly. The game's existing editing tools open from that result. Replaced a text arrow with the shared icon after the design check caught it.
- The final local selection of 468 tests across 70 suites passed with zero skips. The bundled offline suite passed 52 tests and all six web asset checks passed. Full Linux browser runs and their current status are linked in the PR.
