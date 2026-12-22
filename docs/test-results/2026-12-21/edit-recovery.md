# Correcting hours and reviewing old play dates

21 December 2026 · Vestigo · local verification after the release selection work

## What went wrong and what changed

| What a player saw | Correction and evidence |
| --- | --- |
| **Not now still confirmed a skipped game.** Skipping the first of three Switch games removed its row. Keep guesses then confirmed all three in the database. | The selection follows the current review. Skipped and individually answered rows leave the group immediately. Not now is visible on the row. Only the remaining two entries acquired confirmed dates. Group Undo left an earlier individual decision intact. |
| Review dates had a count with no way to check which games were included. | The list shows titles, sources and date ranges with a checkbox for each estimate. Zero selections disable the button. In a library with 39 eligible imports, Show more retained exclusions and left newly loaded games unchecked when a group was already present. |
| A group could report an unconfirmed save as successful, leave stale actions available or obscure a partial Undo. | Each date write requires a history record in the reply. The group stops at the first conflict or missing response. The screen reports confirmed saves and offers a fresh check. Tested empty responses, lost replies after commit and conflicts on the second change and interrupted group Undo. Confirmed that a third request never went out. |
| Recent fixes showed two identical Undo buttons for the same title and hours on two PC releases. | New individual hour corrections save the system and available release evidence at edit time. Confirmed catalog years are marked IGDB. Searching 2018 isolated the right correction from the 1998 release. Undo left the other copy at its corrected total. An original of unknown age did not inherit the remake year. Existing records retain their original labels. |
| An empty success response displayed Saved with no change. Losing the reply after an actual commit instead reported a conflicting edit. | The correction needs a valid preview, matching version and a returned correction record. Ambiguous saves retire the submit button, label the preview Proposed change and offer Check recent fixes. The sheet says Close. Tested one committed edit and a failed request with zero changes. No automatic resubmission. |
| A stale phone snapshot could hide a successful save. | The verification path asks for current history and rejects offline copies. Disconnection offers Check again. Reconnection showed exactly one saved edit. Other offline browsing stays available. |
| A missing total could enable Save. Entering 60 minutes gave no useful help. | A preview needs both totals and game data. Incomplete previews offer Retry preview. Minute validation explains the 0 to 59 range, marks invalid fields and clears after correction. Cancel preserved the original 754 minutes. |
| Recent fixes rounded 12h 23m down to 12h. Can redo offered Undo after a Redo. | The summary retains minutes. The button and filter now share the available-action rule. The Librarian type filter follows the original edit through repeated reversals while its records are available. |
| Filtering during a pending Undo brought back a clickable button. A lost reversal reply could leave stale actions on screen. | The view keeps the pending state through searches and filters. A missing receipt offers a fresh history check, including from a toast. The warning preserves Librarian navigation. Delayed responses produced one request. |
| The Library accessibility check flagged two unnamed hidden buttons. | Initial button text names both actions before counts arrive. Dynamic labels stay in place. The existing label and navigation checks passed. |

## Results

| Selected checks | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Correction, release selection, history and Librarian records | 706 | 0 | 0 |
| Additional history and date rules | 240 | 0 | 0 |
| Browser regressions across Librarian, phone saves, transfer repair and duplicate handling | 161 | 0 | 0 |
| First visit, classics and Librarian home | 21 | 0 | 0 |
| Existing history and accessibility checks | 2 | 0 | 0 |
| New edit recovery and date decision browser cases | 56 | 0 | 0 |
| Bundled phone engine | 606 | 0 | 0 |
| Additional offline engine restarts and replay checks | 12 | 0 | 0 |
| **Total** | **1,804** | **0** | **0** |

These are selected checks run in stages. The 161 broader browser regressions ran before the final date group and wording work. The final browser passes covered the changed flows. Two timing-sensitive checks then used the visible Sections menu instead of navigating away as soon as the database changed. Both passed. Reruns, screenshots, static checks and packaging are excluded from the count. The conflict tests require exactly the injected HTTP 409. The first version of the test harness treated that expected response as an unexpected error.

ESLint and the project type check passed. The phone web files matched the source after rebuilding. The engine bundle was byte-identical to the tested build after final web changes. The separate review includes 14 screenshots, checked at 320, 375, 768 and 1280 pixels.

## Boundaries

Synthetic libraries, local Chromium, Node 23.9.0 and in-process HTTP fixtures. The locally available Node 26 path was an offloaded placeholder. Phone coverage used the shared web interface and the bundled engine under Node. No native iPhone simulator, physical device, live account, production data, release or upload was involved. Group saves remain individual writes. An interruption can leave earlier items saved. History verification reports that uncertainty. Releases without reliable identifying evidence can still share a label. No old journal entries were rewritten.
