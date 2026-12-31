# Remember old games · My systems

December 30, 2026

## What changed

A player could pick only one system at a time. Saving several games could send them back to the beginning, and a familiar title needed a definite answer or a skip. Players can now select multiple systems, work through short groups, set uncertain games aside, and return after saving. No play dates or hours are inferred from browsing.

- A saved game could shift an unseen title to the previous group. Already recorded copies reserve their positions. Every built-in system is tested by removing the first game and comparing the remaining groups.
- Later results could fill an earlier partial group and skip games. Each provider page now starts a fresh group. A test with 48 additional releases in two responses found all 48 exactly once.
- A device bookmark could be written after switching into a household with the picker open. Household mode is checked on read and again at write. Clearing the list preserves game data. The later draft work below supersedes the original in-memory behavior.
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

## Rebuilding a library across decades

### Findings and fixes

- Names people type on the box were easy to miss. “NES” included SNES and “Sony PS2” returned nothing. Prefer exact names and common hardware revisions. A pasted list handles line breaks and repeated systems. Family names like Xbox still require a choice. Overlong pastes show a message and leave the existing field intact.
- Some titles were parsed as system filters. Search now recognizes every full built-in game name. Spelling suggestions require a tap and never identify a saved copy. A search for “Pokémon Red and Blue” presents separate versions. Selecting Red leaves Blue unselected.
- Returning players could land on a whole set of games already saved. Browse past those sets in both directions while preserving the original grouping. Keep partially saved sets visible, let players jump to release years and provide a way back after following a series suggestion.
- A collapsed card hid the confirmation after **Beat it**. The card now shows the outcome when closed and moves it into the editor when open. Removing a pick now offers **Undo removal** with hours, choices and original order intact.
- Finding one late mistake took a long scroll. **View picks** uses short pages and recognizes hardware names from the picker. The review still covers the whole batch and can jump by title, system and release year. After saving, the receipt shows five games first and can expand.
- A server update could refresh a long, unfinished visit. Defer automatic reloads during a visit with unsaved choices. Warn on leaving before a save finishes. The draft work below covers completed checkpoints across restarts.
- Prior checks caught a corner radius outside the design scale and a test that could choose any of three fields. Use the existing 16px radius and target the play-year field by its visible label.

### Verification

- Node 26.15.1 passed all 1,865 checks in the related suites with zero skips. These include 136 new tests plus two design checks. The tests cover all 658 title searches, empty, partial and fully saved groups for all 88 systems, and independent preview, save and Undo checks on the two engines.
- A separate page walkthrough on both engines used 15 systems, 30 games and a Maybe. It searched by the original console names, restored a removal, edited the 30th pick, checked 15 beaten games and 74 hours, verified no invented days and undid the entire batch. Further walkthroughs covered the 48 additional catalog results, a delayed response, a failed save and the Golden Sun pair. Fixtures used temporary libraries and an in-process transport.
- Desktop Safari ran an offline preview with synthetic games. Twelve console names pasted on separate lines resolved in order. Across 22 steps at 390 and 320 pixels and at 320 pixels with doubled text, the page stayed within the available width. A 14-game review included seven systems and 26h 30m after a late edit.
- The browser suite includes the corresponding narrow layout, paste, filtering, receipt and navigation checks for Chromium in CI. The local environment could not open the browser suite's loopback listener. No production data or physical iPhone was used.

```sh
node --test --test-concurrency=1 test/librarian-*.test.js test/classics.test.js test/consoles.test.js test/brand-seam.test.js test/page-change-css.test.js test/touch.test.js test/import-*.test.js test/transfer*.test.js test/suite/{playthroughs,librarian,import-export,adversarial-history,size-scale}.test.js
node --test --test-concurrency=1 test/suite/ui-e2e-{my-systems,quick-log,librarian-journeys}.test.js
```

### Recovery after a wrong guess

- Searching for The Lost Age in 2002 could give a generic empty screen and clearing filters erased the title. Explain what the year means, show the other release year beside the suggestion, and offer **Search all years**. If the console is wrong, **Search all systems** keeps the game name.
- The expanded list closed each time a player moved between consoles. Keep the chosen layout until the player collapses it, leaves the view or shortens the list.
- The new long-session browser check could inspect the game list before the review request returned. Wait for the review menu before checking the names.
- On each isolated engine the page recovered from the wrong year, a spelling error and the wrong platform in succession. The existing pick stayed selected and no dates or game rows were created. The long walkthrough also checks that the chosen layout stays open on each system.

- With doubled text in a 320px Safari frame, the Game Boy Advance dropdown widened the page by a pixel. Bound the field to its grid column and leave room for its focus ring. The final 66 measurements stayed within the original widths.

## Returning over several visits

- The old device bookmark could remember systems but lost picks and Maybes on exit. Store a separate, revisioned draft per library and show its status. Resume from Librarian, including when the only unfinished work is a Maybe. Clearing a draft asks first and leaves saved games alone.
- Keep the console picker, console order, current group, current catalog pages, prompted series return, search, filters, expanded details, hours, play windows, ratings, routine calculator, the page of picks and the last visible card. Wait for the page to be visible before measuring it. A console link only chooses the starting point once.
- A late search could try to draw on the next page. Discard replies for a detached view. Five browser cases also exposed inaccessible Edit targets after the edition labels changed. Restore the short name for unique titles, with the system and year for repeated titles.
- Opening a saved review runs a new preview. A sync that added a selected copy no longer drops the answers. Preserve them for comparison and require removal of the duplicate. Saving games and retiring those picks use one transaction. Maybes survive. Undo does not queue a second save.
- Confirm the last request again if its response was lost. Block stale edits after a second tab writes, after clearing and after a library replacement. Drafts never grant permission to add games. A forced close during an unconfirmed write can lose the latest changes. Uploaded progress files must be selected again.

### Verification

- Node 26.15.1 passed 1,921 related checks, zero skipped, including two full database reopen paths, review rollback, stale revisions, Undo, invalid inputs, missing provider cache and an embedded backup restore. An additional two-member household test passed after restart. The local API harness used an in-process transport because local listener creation was unavailable. Lint and type checks passed.
- Ran six page walkthroughs on each of the server and embedded iPhone runtimes, with synthetic data. Reopened on the second page of 30 picks across 15 systems, in a filtered Game Boy Advance search, while editing game 30 and on a later catalog set out of 48 extra releases. The long batch saved 74 hours once and undid cleanly.
- Reopened both Golden Sun editors with a Christmas play window, 22 and 37 hours, a routine, a rating and Advance Wars as a Maybe. Checked two consecutive review reloads, a separate later save of the Maybe, declined duplicate hours after sync, a lost connection, retry and an older tab after a clear. No game was added by resuming.
- In desktop Safari, closed and reopened an isolated preview tab with Golden Sun beaten, 22 hours and Advance Wars as a Maybe. Pause and Continue returned to the same Maybes screen. This preview simulates storage. The database tests above exercise actual persistence. Browser automation for the integrated app is in CI. No physical phone or production library was used.

### Return to an edit

- The last removal lost its Undo option when the screen closed. Preserve one removed answer and its original position until it is restored, superseded, saved or cleared. Returning from review also restores the original pick filter, page and scroll offset. A confirmed Maybe no longer causes a leave warning or holds up an automatic update.
- Repeated the 30-pick walkthrough on both engines. Reopened between removing Golden Sun and restoring its 22 hours. Reopened a review launched from the PlayStation 3 filter, went Back and found the same two results.
- In a separate layout simulation, changed the card spacing from 300 to 410 pixels during a restart. Both engines kept Advance Wars at its original 47-pixel inset. The series return, title search and Maybes shortcut also passed.
- Exercised all 658 built-in titles in 50 mixed drafts per engine, with all 88 systems and five database restarts per engine. Compared ordered pick references, hours, years, ratings, statuses, Maybe references, systems, stage and page. No game was added.

### Search and catalog interruptions

- Pausing immediately after entering “Golden Sun GBA SP” could save the old N64 and 1997 filters before the search finished. Resolve a typed system when saving the unfinished search, clear the previous console’s release year and do not reuse an earlier title’s results.
- Two Show more buttons could compete. Show the games already fetched first, then request the next page. Preserve verified pages on reopening, and rerun the check for games in the library. Keep direct title matches ahead of recognition clues from other systems.
- Continuing from a receipt could take someone from the online catalog back to the built-in games. Restore the same set and filter already saved cards only after dividing the original result into sets. Checked all 64 ways to save games from the first six without moving the next six.
- A connected catalog pick could no longer pass review if the provider was disconnected later. Reuse only the previously verified record in the library draft. A new unverified ID and a submission outside the draft still fail. Dates, titles, hardware, duplicate checks and final review still apply.
- Both engines reopened the interrupted Golden Sun search with two GBA results. Searching a synthetic catalog on one system and across all systems recovered the same 48 titles in order with the final game selected. Continuing after saving a selection in the first set kept games 7 through 12 on the next screen. The preceding set contained the five remaining cards.

The related local suites passed 1,923 checks with zero skips before the final browser corrections below.

### Browser and restart regressions

- On both browser runtimes, a 14-pick visit initially reported 13 saved. A trusted click can run microtasks between event listeners. Observe changes after the card and tray handlers, and record native disclosure changes directly after their state changes. Keep the assertion for all 14.
- The last promoted Maybe could vanish from the current screen after a reload while the player was still editing it. Keep the decision order until they leave that list. A promoted game counts only as a pick. On both engines the 14-game walkthrough saved 1,590 minutes once. A later 12.5-hour draft for Advance Wars reopened with its card in place, zero undecided games and no additional saved hours.
- On December 31 UTC, the default 365-day Insights fixture started in January. Its eras correctly showed no year headings. The contrast test now selects the full seeded span. Verified the same seed produces 12 months and one starting year in the default range and 18 months with two starting years in the full range. All focus, contrast, element and theme checks are unchanged.
- The previous integrated run had 8,971 passes, the three failures above and one separate root-only check. The browser suite must run again on the corrected revision.
- The 14 focused checks passed after these corrections, together with lint and type checks. Two mixed sequences covered 264 actions and 72 restarts with no remaining state differences after preserving the decision order.

### Two tabs and interrupted searches

- In an older tab, choosing **Reload newer draft** copied its search into the newer draft. A search for Mario even brought back a draft somebody had just cleared. The page was using the same refresh that normally preserves typed searches after edits. It now opens the current library draft without replaying the old text, scroll position or link.
- Reproduced on both engines. Tested again with a cleared draft and with Golden Sun at 25 hours plus Advance Wars as a Maybe. The older tab accepted both changes one after the other. The newer answers and revision were untouched. The cleared draft stayed empty. No games were added. Both cases are covered by browser tests.
- Six additional navigation sequences compared visible state after 792 actions and 235 reopenings. All comparisons matched. Two sequences exceeded the local test process memory limit on the first attempt. Both completed when repeated with the same inputs and a higher limit.
- A remaining device bookmark or an in-memory console list could offer **Continue with Nintendo 64** after another device cleared the draft. A library with draft support now takes precedence even when its draft is empty. Both engines passed conflict recovery, a fresh page and returning in the same tab with the old bookmark intact. Older servers still recovered a solo Game Boy Advance bookmark. Household mode ignored it.
- The 1,923 related checks passed again with no skips during this pass. The 14 focused checks, lint and type checks passed after both two-tab corrections. The separate iPhone engine and connection checks passed 638 and 51 cases on the preceding revision.

### Small phone and the Library tab

- The 320-pixel SSX walkthrough saw the correct 13 hours 30 minutes in Tidy up but timed out looking for that total in Library. The Back transition can change the URL while the previous heading is still on screen. A generic readiness check could then scroll the outgoing page. When the saved position of Tidy up was restored, the first Library tap returned to the top of Tidy up as designed.
- A controlled transition check ran the actual tab and scroll functions with 12 saved positions and two timings. The generic check stayed in Tidy up in nine of 24 combinations. Waiting for the Tidy up heading reached Library in all 24. The browser regression now also requires the top position and Library URL. Both totals, the PS2 hours, release year, tab restoration and backup navigation assertions remain. No app behavior changed for this finding.
- The full local run on the two-tab correction passed 1,923 checks with no skips. The iPhone engine passed 638 checks and 51 connection checks. The Node 22 and 24 compatibility jobs passed. Browser coverage runs separately in the integrated job.

### A first click following a search

- In the two-tab case, real clicks could leave **Reload newer draft** in place on both engines. In desktop Safari, typing Mario Kart before clicking triggered pointer down, change, blur and pointer up. The button changed its text node even when its label stayed the same. There was no click until the second try.
- Keep the button’s text node when its label is unchanged. The same sequence now ends in click and navigation on the first try. Mario Kart and SSX each opened the newer Golden Sun draft with 25 hours and a blank search. The integrated regression still requires a single click with the edited search focused.
- The preceding integrated run passed 8,977 checks, failed both first-click cases and skipped the separate root-only case. The PS2 walkthrough passed on this run. A separate SSX check on both engines confirmed two games and 810 minutes after both saving and reopening. See the pull request for the final results.
