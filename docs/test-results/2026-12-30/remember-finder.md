# Remember old games · December 30, 2026

A search could be empty because a player had not chosen the correct console. Two handheld sequels were missing from the built-in catalog. A search for a Roman numeral could also match the next game in a series. The finder now searches across systems when a shelf has no match, respects explicit system and year filters, and keeps recognition clues separate from identity. Overlapping achievement names with different matches no longer award either game a badge.

A play estimate that ran into another year could supply an ending date the player never chose. That choice now starts at Not sure. A selected finish can also limit estimated play, unless the player continued after the ending. A batch receipt now shows each saved game, platform, progress, hours and a link.

## Verification

- 1,248 checks passed locally with no skips on Node 26.15.1, covering the server and embedded engine. This includes 20 new finder cases, four cross-system and remembered-year checks, and two added releases in the catalog coverage.
- A second pass replaced the default console with a mixed shelf and illustrated system choices. It moved the optional questions behind Add details, added a way back to the same system and checked a launch shortcut in Safari.
- The new cases cover console words, nicknames, numbered games, clues, cross-system results, year limits, ambiguous achievement aliases, two separate games, dry runs, repeat submissions, completion, totals and Undo.
- The page module was exercised with in-process requests and temporary libraries in both runtimes. The checks included a delayed provider result, an existing manual game, switching platforms with an open draft, a field error, edits, review and Undo.
- A standalone offline Safari preview used the page and built-in catalog with simulated saves. The preview covered choosing two games, leaving the year unknown, keeping play after the ending and opting into a story estimate.
- The final year-picker pass used 35 focused checks, including a new case for separating release dates from personal memories and ignoring hidden games. Both in-process page journeys passed again with remembered-year hints, the launch shortcut and a return to the same system. These checks overlap the earlier run.
- Leaving while a response was pending could update controls on a discarded view. Reproduced this after a simulated save, guarded the late callbacks and verified both in-process page journeys after replacing the view during review. The offline preview also passed two picks, a launch shortcut, an estimate, review and continued browsing.
- The layout checks found three off-scale corners in the new controls and game cards. Corrected them to the existing sizes. All 23 non-browser style, touch, layout and sizing checks passed. Local browser launch is restricted, including the separate content policy check.
- Lint and project type checks passed. The additional full-browser scenarios are separate from the local count and require the browser test job. No physical device was used.

Run the local suite with the following command in a checkout with dependencies installed.

```sh
node --test --test-concurrency=1 test/classics.test.js test/librarian-*.test.js test/suite/librarian.test.js test/suite/playthroughs.test.js test/page-change-css.test.js
```

The browser cases are in `test/suite/ui-e2e-remember-finder.test.js` and `test/suite/ui-e2e-librarian-scenarios.test.js`.
