# First day with a full Vestigo library

21 December 2026 · Local server 1.0.14 candidate and shared iPhone interface. This follows the [first-open walkthrough](first-open.md).

A person arriving after an import has three immediate questions. Did my games arrive? Are these hours right? Can I organize a few games without changing everything else? This pass used fresh browser profiles, three synthetic services, overlapping games, an excluded copy and a hidden game. No participant or production data was used.

## Findings and fixes

| What happened | Change and evidence |
| --- | --- |
| Choosing Xbox showed 107h for four games. Opening the same titles on Steam had contributed an extra 100h 30m. | The Library now selects matching copies before calculating hours, recent play, rank, totals and pages. In this fixture Halo has 5h, Hades has 1h 30m and the other two have no recorded Xbox time. The result is 6h 30m. |
| Steam and an Xbox account matched Hades and Celeste because each game had both kinds of copy. | Both conditions now apply to the same copy. The empty state explains which account and platform were combined. Removing the platform restores the four Xbox games and survives reload. |
| Two copies on one service qualified for “On several platforms.” | The filter is now “Multiple copies.” Halo has 300 minutes on one account and 14 on the other. The account views separate them and Xbox counts 314 minutes. |
| A healthy account message named just one of three accounts. | Today shows how many scheduled accounts synced and the age of the oldest successful sync. Warnings, pending sign-ins and incomplete imports take precedence. |
| Today showed 112h, Library 110h, and Librarian 111h 30m. Hades also showed 102h on a shelf and 101h 30m on its page. | The default hours-and-minutes format now preserves the minutes on these screens and in Find. Today shows 606 games and 111h 30m. Library shows 605 visible games and 109h 30m. Hiding Uncharted keeps its 2h. Explicit decimal preferences are respected. |
| It was hard to tell whether a duplicate was counted or why an empty calendar could go with many hours. | Read-only breakdowns explain platforms, hidden time, excluded copies and dates. Hades counts 100h from Steam and 1h 30m from Xbox. The 100h PlayStation copy is separate. All 111h 30m are undated in this example. Librarian explains that supplying dates is optional. |
| Following View hidden games left the panel covering the list. An excluded five-hour copy said “no play recorded.” | Close the panel before navigating. A single excluded copy now shows the amount outside the total, with access to its breakdown. The tests check both screens and compare the stored minutes. |
| A played-only preference could leave four games looking like the whole library. With everything hidden, a visit from Today could lead to a generic empty search. | Identify the played subset, offer Show all 605 visible games and keep the saved preference. The all-hidden case offers an explicit reveal without changing any hidden flags. |
| Filter controls ran off a small screen. | Give active filters their own row, keep Clear all separate from scrolling choices, and retain 44-pixel touch targets on phones. |
| The old flow offered to assign 601 statuses in one list. Lack of tracked play read as proof that a game was never played. | Big groups open Librarian’s searchable 12-game pages. Backlog is an optional list of games to play later. The new flow says “No play recorded.” A single pick is confirmed by name. |
| A second search or changing pages dropped earlier choices. | Status picks now persist through filtering and paging. Clear page affects the current page. Clear all selections resets the selection. The review step shows the chosen games. Date corrections and other bulk changes keep their page boundaries. |
| Saving one game could be difficult to trust. | The walkthrough selects across pages, cancels a two-game preview, clears it and adds only Forza Horizon 5. Exactly one status changes, 600 other suggestions remain, and Undo restores all 601. Every copy retains its minutes. |

## Compatibility

The Library requests `scope=source` on the games list for a platform or account. The response echoes that scope. Clients that omit it still request whole titles. Against older servers the new interface identifies the result as across all copies. A title’s detail still combines every counted copy. Filtering never changes saved hours. This work changes no provider sync rules or database schema.

## Evidence

- `test/first-day.test.js` checks both runtimes against independent sums, including 288 combinations of platform, account, visibility and pagination. These are comparisons inside the tests.
- The 5,000-game fixture has 9,997 copies and two Xbox profiles. All 4,998 Xbox matches appeared once, in descending playtime order across 42 pages of up to 120 games. The test compares every row in the games and entries tables with its earlier snapshot after browsing.
- `test/suite/ui-e2e-first-day.test.js` exercises the server and the iPhone web interface with simulated native navigation. The focused run caught the stuck panel, the misleading zero and an incorrect attempt to tap the desktop Back control in app mode. The new test uses the visible Back control.
- The server suite initially hit 15 denied loopback connections in the Xbox fixtures. Passing local HTTP requests through the in-memory Node transport resolved them. No external Xbox or other provider requests were made.
- Verification used Node 23.9.0 and Chromium. The Node 26 executable was unavailable locally. The browser checks use scripted journeys. Real people, production traffic, live provider sync, native iOS builds and physical devices remain outside this pass. Nothing was published.

## Results

| Group | Passed | Scope |
| --- | ---: | --- |
| Server and shared logic | 1,433 | Selected suites including the independent account comparisons and the 5,000-game checks |
| Browser | 402 | 389 in the broad pass, 16 focused first-visit cases with 14 repeated, plus 11 targeted checks |
| Bundled iPhone engine | 606 | 23 suites including lifecycle, account return, local storage, overlap and recovery |
| **Total** | **2,441** | No failures or skips in the counted passes. Repeated cases counted once |

The broad pass covered the interface before final filter wording and spacing changes. The targeted runs rechecked the affected views. Lint and type checking passed. Rebuilding the phone bundle preserved its tested engine hash. All ten changed web assets matched the bundled files byte for byte. A separate walkthrough captured ten states at each of 320, 375, 768 and 1,280 pixels with light and dark appearances across the set. No page overflow, failed requests or page errors occurred in that walkthrough.

Local evidence includes the walkthrough, before-and-after gallery, test logs and both patch sets. The gallery, screenshots and intermediate failed attempts are separate from the counts above.
