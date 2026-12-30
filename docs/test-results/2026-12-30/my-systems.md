# Remember old games · My systems

December 30, 2026

## What changed

A player could pick only one system at a time. Saving several games could send them back to the beginning, and a familiar title needed a definite answer or a skip. Players can now select multiple systems, work through short groups, set uncertain games aside, and return after saving. No play dates or hours are inferred from browsing.

- A saved game could shift an unseen title to the previous group. Already recorded copies reserve their positions. Every built-in system is tested by removing the first game and comparing the remaining groups.
- Later results could fill an earlier partial group and skip games. Each provider page now starts a fresh group. A test with 48 additional releases in two responses found all 48 exactly once.
- A device bookmark could be written after switching into a household with the picker open. Household mode is checked on read and again at write. Clearing the list preserves game data. Unsaved games and Maybes stay in memory.
- The system picker obscured too many choices at double text size. The storage notice moved above the list and the footer now uses a shorter count. Compact game details reduce movement when marking a game. Narrow layouts were checked again.
- The separate review now labels the release year explicitly. Seeing another game in the series or giving an earlier game a year can suggest a next step. Neither action copies answers to another game.

## Local checks

- 1,290 related checks passed on Node 26 with no skips. The 21 My systems checks include every system label and alias, suggestions, late metadata, empty and already recorded games, persistence boundaries, pagination and both engine modes. The 23 style, touch and layout checks are included in the total.
- Each isolated library offered 658 built-in games in 147 groups across 88 systems. The full catalog was previewed, saved as 658 distinct games, checked for zero invented hours and dates, submitted again to check duplicate refusal, then undone. Every title returned to the shelf.
- The page was exercised in a simulated document using disposable libraries on the server and embedded iPhone engine. An eight-system walkthrough covered a title remembered by association, an uncertain game, a shared year chosen explicitly, navigation, review, save, a return to the same group and Undo. A second pass used synthetic IGDB responses to check paging and receipt handling. Earlier search, receipt, error recovery and navigation tests passed again.
- The offline preview ran in Safari at desktop width and in 390 and 320 pixel layouts, including 320 pixels with text doubled. The simulated receipt for two games without dates or hours excluded the Maybe. The series link focused the DS game without adding it. The preview uses placeholder jackets and simulated saves.
- Lint and project type checks passed. Local HTTP fixtures used an in-process transport. Full browser tests are in `test/suite/ui-e2e-my-systems.test.js` for CI. No physical device, live catalog request, production database or user history was used.

Run from a checkout with the test dependencies installed.

```sh
node --test --test-concurrency=1 test/librarian-my-systems.test.js test/suite/ui-e2e-my-systems.test.js
```

## Remembering hours and seasons

The editor uses the whole row for the selected game. The status can stand alone. When the library has a duration, a player can choose it on the closed card or adjust it in the editor. The expanded editor separates total time from the date clues. An optional routine estimates a total from sessions per week, minutes per session and weeks or months. A month here uses the average calendar month. Applying a routine replaces the total once. It leaves the calendar alone.

### Findings and fixes

- The old narrow cards hid the time estimate among other questions. Use a single expanded editor, explicit estimate buttons, hour adjustments and a live summary. The system picker now uses local illustrations. Some systems share a case shape.
- A similarly named edition could inherit an unrelated story estimate. Match its platform, year and known launch day before using a built-in clue. Preserve minute precision and show longer estimates only where available.
- A Christmas gift could be mistaken for a one-day play. Keep the gift year separate and ask how long the person played. A gift by itself leaves the hours undated and the finish year unknown. Editing a later play year preserves the gift. A separate export field keeps it out of the play year.
- Changing the year after picking a month could drop the month. Offer compatible years only. Exclude pre-release months, clip partial periods to the release day and keep winter and Christmas intervals across the new year.
- A saved game could display a gift as a play year. The game page shows the clue directly. More specific dates replace obsolete calendar clues.
- Safari lost the arrows on date fields. At 320 pixels with double-size text, the editor produced horizontal scrolling. Retain the native field styling, give the text enough height and contain long select labels.

### Evidence

- Node 26 ran 1,727 checks, all passing with no skips, across Librarian, consoles, classics, transfer, import, history and related interface checks. The calendar tests compare the editor with the engine for over 20,000 valid choices and check dates at boundaries independently. The focused file has 16 cases, including mixed invalid saves, Undo and repeated CSV and JSON imports. ESLint and type checks passed.
- In isolated server and embedded iPhone libraries a player chose the two Golden Sun games, set Advance Wars aside and reviewed before writing. Golden Sun kept 22 hours and a Christmas 2001 gift with no calendar days. The Lost Age kept 37 hours from April 14 through July 13, 2003. The total was 59 hours. Neither game received a finish date. Undo restored the empty library.
- Choosing three months from Christmas 2001 instead bound 22 hours to December 25 through March 24. The player could also choose 2003 as the play year, clear it and add 2004 while keeping the 2001 gift. Three sessions of 45 minutes each week for eight weeks yielded 18 hours.
- The rendered page was exercised in a simulated document against the two engines. Desktop Safari ran a standalone preview with sample data. Seven states fit the 390 and 320 pixel layouts and the latter with doubled text. The local browser harness could not open its loopback listener. Chromium cases are included in the PR workflow. No physical iPhone or live library was used.

```sh
node --test --test-concurrency=1 test/librarian-*.test.js test/classics.test.js test/consoles.test.js test/brand-seam.test.js test/page-change-css.test.js test/touch.test.js test/import-*.test.js test/transfer*.test.js test/suite/{playthroughs,librarian,import-export,adversarial-history}.test.js
node --test --test-concurrency=1 test/suite/ui-e2e-my-systems.test.js
```
