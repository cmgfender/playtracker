# First visit to a full Vestigo library

21 December 2026 · Local changes on the server 1.0.14 review branch, based on 50e2f28 plus the pending local changes.

## The visit

A fresh browser opened Today with 1,200 synthetic games and three accounts. Steam had just succeeded, Xbox had a warning and PlayStation had synced earlier. There were 960 games with play recorded, 240 without, and 14,745 hours 25 minutes in the library. No sessions had been tracked since import.

The first screen originally emphasized zero minutes this week, claimed sync was up to date and presented ordinary suggestions as fixes. The first job was to find out what arrived, check the account that needed attention, then get to a game without having to learn the app.

## Findings and changes

| What happened | What changed | How it was checked |
| --- | --- | --- |
| Zero minutes this week looked like the import had failed. | Today presents the collection and explains which time counts. Find a game, Browse library and platform links come first. The overview can be dismissed on this device. | Fresh, manual, zero-minute, sample, custom layout, dismissed, setup checklist and on-device mode. |
| A successful Steam check masked an Xbox warning. Incomplete imports and sign-ins looked finished. A narrow screen could fold a failure into optional work. | Today checks each account, names the problem and links to Accounts separately from library suggestions. Pending imports show remaining titles. The checklist and account views use the same warning and partial-import states. | Good Steam alongside warning, unchecked sign-in, hourly limit with 75 titles left, paused, failed, overdue and recovering accounts. |
| A plus button covered parts of the recommendations on a small phone. | Add play sits in the first-visit card in the mobile browser. The app keeps its own add control. | Light and dark layouts at 320, 375, 768 and 1,280 CSS pixels, including an emulator of the app shell. |
| A zero-minute entry was described as never played. | The recommendations, search, library rows and filter now identify missing play records. A known play with unknown hours stays distinct. | Unknown dates, manual completion without hours, zero-minute titles, private games and a session with recorded time. |
| The original Halo could fall behind six other titles and appear to be missing. | Quick searches prioritize exact titles, then normalized names, before the result limit. The search dialog offers all matches and avoids claiming a partial match is missing. Explicit library sorts stay intact. | Eight Halo titles, accents, Roman numerals, editions, literal percent sign, pagination, adding a title and opening the full results. |
| Three pairs of Hades copies were described as three affected games. A pair showed 189 hours while the game held 283 hours 30 minutes. | Today counts pairs. The comparison shows both totals. If other time counts, a user must choose which copy to keep and can see what will remain. The batch shortcut is unavailable for this decision. | Three accounts at 94 hours 30 minutes each. A separate three-import case rejected the shortcut, left the preview unchanged, retained 189 hours after one exclusion and restored 283 hours 30 minutes on Undo in both runtimes. |
| Librarian suggested 994 tasks, including 962 dates with no known conflict. | Those estimates are available in Optional. The 32 remaining suggestions include 3 overlaps and 29 possible matches. Check hours opens the three comparisons. Conflicts with actual releases stay in Review. | The same library before and after, plus regional launch dates, edition checks, mark for later, keep, undo and manual corrections. |
| The account label printed on an overlap was missing from search. Counts represented the unfiltered list. | The review filter searches account names, platform names and copy titles. Tabs and groups reflect matching suggestions. | Family Xbox returned two of the three pairs. Hades had four optional rows, including three uncertain dates. Browsing and filtering preserved the library total. |
| The new hours shortcut initially reused the identifier of a numeric input. | The shortcut now has its own identifier. | The existing Move play case can again edit hours, reject an excessive amount and show the available maximum. |

Back already restored the correct library page. The new scenario opens the 410th game, returns to that title with keyboard focus and loads the preceding page without duplicate links. The platform shortcut also finds an unplayed game while the normal library preference hides those titles.

## Local results

| Group | Passed | Evidence |
| --- | ---: | --- |
| Server and shared logic | 1,131 | Selected suites including first-open, duplicate review, session and account safety, release dates, history, corrections, backups, restore and recommendations |
| Browser | 368 | 360 of 361 in the broad run. All 24 focused checks passed, including the remaining wording assertion, 16 repeated first-visit scenarios and 7 additional cases |
| Bundled phone engine | 606 | 23 suites. The lifecycle suite passed all 81 checks after allowing the file to finish. Six timing checks passed with the local transport adapter inherited by child processes |
| **Total** | **2,105** | No skips within the counted groups. Focused repetitions counted once |

The browser assertion now verifies the new wording on the named zero-minute game and rejects it on games with evidence of play. The old test expected “Never played.” The lifecycle file needed about 128 seconds and initially exceeded a 90-second file limit. The timing checks initially tried to open a loopback socket, which the environment refused. The rerun used the same in-process transport as the parent. The engine hash stayed unchanged after rebuilding with the final web files. All ten edited web assets matched the copied files. Lint and the project type check passed.

New coverage lives in `test/first-open.test.js` and `test/suite/ui-e2e-full-library.test.js`. Changes to existing assertions cover the new labels, date categories and account presentation.

## Scope

The available runtime reported Node 23.9.0. The local Node 26.15.1 executable was an unhydrated file, so this pass does not establish Node 26 compatibility. Run the candidate on the deployment runtime before publishing. Browser tests used local transport and controlled fixtures. The user journey was a scripted walkthrough. No independent testers, physical iPhone, Xcode build, live provider sync, production writes or deployment were involved.
