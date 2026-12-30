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
