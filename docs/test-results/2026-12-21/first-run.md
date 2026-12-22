# First visits and remembered games

21 December 2026 · Local verification on top of Vestigo 1.0.15 and the previous local improvements

## What broke and how it changed

| Starting point | Problem reproduced | Correction and verification |
| --- | --- | --- |
| No library, first phone visit | Connect was below the bottom tabs. The five steps made an account look mandatory. | Today shows Connect, Add play, Remember old games and file import with short explanations. The detailed guide opens on request. Checked the button bounds, picker, cancellation and single Add play form. |
| One game, no account | The mobile Library relied on an unlabeled visual plus for manual entry. | Add a game opens the title form. Saved Paper Mario with no date or minutes, reloaded and verified one game, zero hours, no account and no session. |
| Account connected, nothing received | Empty screens suggested connecting again. | Today, Library, Activity, You, Insights and Year in Review offer the existing account. Tested first report, pause, pending sign-in, error and empty successful sync. A failed status request gives recovery guidance. |
| Tracker that sends its own reports | Accounts advertised scheduled checks and live presence even though these trackers send reports. | Removed the inapplicable schedule, live line and Sync all from tracker-only Accounts. A mixed list distinguishes reports from checks. |
| Two accounts on the same platform | Games on Upstairs opened the entire platform. A default filter hid Still sealed and added the other account’s time. Both screens said two games. | Carry account ID and include unplayed games on this visit. Upstairs shows Dusk and Still sealed with 12h 34m instead of 16h 55m. Reload preserves the selection and the saved preference is unchanged. |
| Beat a game without measuring time | Activity claimed nothing had been played. Library presented 0m as measured time. | Separate played status from recorded minutes. Library can say Hours unknown. Verified adding 30 minutes and undoing just that session preserves Beaten and kept playing after reload. |
| Past hours with no dates | 12h 34m became 13h in summaries. Activity offered a wider range that could never show undated hours. | Use the selected time format consistently. Explain what the lifetime total includes and link to optional dates. Checked Today, Library, You, Activity and Insights against 754 saved minutes. The date action is above the phone tabs in the 375px example. |
| All games hidden | Today suggested adding more games and offered a picker with no candidates. | The overview links to a hidden-only list. Opening it leaves the hidden count and visibility flags unchanged. The automatic suggestion panel stays out of the way. |
| One finish in 2001, 100% in 2003, no hours | The year API returned the win, but the review said nothing was recorded. Navigation skipped both years. | The year response supplies finish years separately from the playtime calendar. The review shows the dated finish even at zero minutes. Removing the 2003 date removes the navigation step. Verified zero fabricated sessions and minutes. |
| A year with nothing timed | The page fetched all game names and recommended dating hours even when no hours existed. | Read the lifetime totals instead. Show the existing finish, a link to other finishes or review guidance as appropriate. Verified the no-minute visit requests no title list. |
| A short play and a large collection | A 17-minute session appeared as 0.3h. A display limit could obscure whether older finishes were reachable. | The default review displays 17m. The large test checks 1,200 finishes in a year, 50 visible rows, two other dated years and an undated win. No invented dates. The achievement-only case also supplies the correct year. |

## Final results

| Local selection | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Server and shared domain behavior | 1,077 | 0 | 0 |
| iPhone JavaScript engine | 606 | 0 | 0 |
| Browser journeys | 356 | 0 | 0 |
| Additional setup, accessibility and year checks | 6 | 0 | 0 |
| Total | 2,045 | 0 | 0 |

All four final runs also had zero cancellations and zero pending tests. Counts exclude reruns, diagnostic probes, the screenshot matrix and gallery checks. ESLint, project JavaScript type checking, package asset comparisons and the whitespace check passed.

## Evidence and scope

The previous local changes were replayed on the release separately. GitHub PR #285 merged at `863c054167b373e3aafb4cd9ea9bd13ab4758d1c`. The changed path set and all 11 Git blob IDs match the tested release files. No live library, account, update, publication or deployment was used.

- Server checks covered console copies, Time Machine dates, play history, snapshots of Library and Activity, correction logic, status dates and Librarian. The extra finish-year test covers both estimate settings.
- Browser checks used fresh synthetic data, including 14 new journeys in each of two runtimes. They also covered first imports, account lifecycle, offline return, quick logging, copy selection, startup, recovery and the release screen. Six additional checks covered first setup, empty states, history, accessible controls and year navigation.
- The screen sweep opened 16 routes in fresh browser profiles across eight library states and four layouts. It included an empty library, a waiting tracker, a win without minutes, undated hours, unplayed games, all hidden, mixed copies and 1,200 games with a provider warning. The four layouts were 320px, 375px, a simulated 375px iPhone shell and 1,280px. All 512 combinations were present. No horizontal page overflow, flagged text placeholders, page exceptions or recorded HTTP failures. Control-name and clipping checks were heuristic. The first large sweep exceeded its file timeout and was replaced with a full rerun.
- The empty-state fixture previously inherited the connected tracker from the preceding test. It now starts each case with a fresh app. Assertions that expected rounded hours or 0m for unknown time were updated to check the new display. The Undo test still checks the stored record and the identity of the reverted action.
- The iPhone JavaScript bundle was rebuilt from this checkout. Nine changed browser assets matched their packaged files byte for byte. Engine tests and browser simulations do not cover native UIKit, WebKit or a physical phone.
- Used Node 23.9.0 and local Chromium with synthetic data. In-memory HTTP transport allowed the real request handlers to run where local listeners were unavailable. Live provider calls were blocked. No Node 26 or native Apple build was run in this pass.

## Pending branches

The independent Captures PR #282 and performance PR #277 were excluded. In an isolated comparison the Captures stylesheet appended rules at the same location as earlier local work. Preserve both groups. The offline shell needs both `/pages/backups.js` and `/pages/captures.js`. More combined cleanly in a three-way comparison. The performance patch did not apply directly to `src/services/sync.js` even on the unmodified 1.0.15 baseline. Check the final merged trees before adopting either change.
