# Vestigo server and web interface verification

December 21, 2026 · Local candidate against server 1.0.14 (`50e2f28`) · Node 26.15.1

This pass combines the pending chart, release date and duplicate review changes with the System release notes, Checkup and backup work. The earlier investigations are in [release evidence and charts](release-evidence-and-charts.md), [duplicate reviews](duplicate-decisions.md), [release notes](server-release-notes.md), [Checkup rendering](checkup-render.md) and [backup confirmation](backup-confirmation.md).

## Findings and fixes

### Copies, accounts and play dates

- A replacement account could inherit an answer to a duplicate prompt when it reused an entry number. This affected Keep, Later and Count both. New answers identify the two copies independently of their changing minutes. Disconnecting an account retires older entry-specific answers for that account only. Verified in both runtimes with the same title and hours, a routine sync, a reused entry number and unrelated decisions.
- Changing cover metadata brought back an answered missing-copy warning. A legacy game-wide answer could hide a later disappearance. The saved answer now identifies the copy and the start of that absence. The check for stale open screens still compares the full copy. Older game-wide answers only cover copies already missing at the time. Tested undo, return, later removal and two missing copies.
- A play-year sheet could save against a different release date from the one it had previewed. The sheet now sends the displayed copy version, refuses a changed selection and offers to review the current play. The Melee browser test changes the release day between preview and save and verifies that only a fresh selection succeeds.
- Checkup attached every platform on a game to each missing copy. It called a connected custom tracker an import and counted three copies as three games. Each warning now uses its own source. Custom trackers and unlinked imports have separate labels. The list filters by account, shows the hours and missing date, and offers Keep hours before Exclude copy. A single remaining row cannot inherit a hidden search filter.

### Backups and recovery

- A same-name replacement could be downloaded or previewed from an old list. Both screens now send the selected backup’s read version. The server streams the file it actually checked. Restore checks the selected file again after opening and after making the safety copy, in addition to its existing content check. Verified a replacement with identical size and modification time and a swap during the safety copy. The current library kept its newer note.
- The initial guard mistook a metadata-only change on the Mac for a new backup. The read version tolerates that change when a file identifier is available. Deletion keeps its stricter version. A stale download refreshes the list before asking the browser to save.
- Same-minute copies looked identical, and the list called manual saves scheduled. Settings and Librarian now share descriptions with purpose, year, seconds, size and a number for same-second copies. Restore points is linked from Settings. The selected description carries into the comparison.
- After a restore from Settings the shortcut could open the dialog again. It now clears the one-time request. At 320 pixels a stale-file warning blocked the next button. It now appears inside the refreshed dialog. Both browser variants completed the stale-selection, retry and restore journey.

### System

- Clearing the error log made System say Healthy despite an active sync problem or a failed backup. The header now checks enabled accounts and the latest backup error independently. It links to Accounts and Backups when needed. Disabled accounts do not cause this warning. Tests cover the failure and recovery for each case.
- Release notes appear above server metrics. The header shows the effective time zone and uptime in plain language. Node version information remains available under Storage. The device-only page omits server controls.

## Results

| Local group | Passed |
| --- | ---: |
| Server, account changes, charts, history, backup, restore, settings and offline behavior | 1,109 |
| History, library, playthrough, Nintendo and service connection suites | 322 |
| Packaging, concurrency and scale | 30 |
| Random operations and two library invariants | 27 |
| Browser tasks covering account lifecycle, Checkup, Librarian, backups and System | 173 |
| Browser tasks covering phone layouts, in-app navigation, first tasks and Librarian home | 173 |
| iPhone page restart, offline retry, restore and logout | 1 |
| Bundled iPhone engine | 606 |
| Login bridge and secure connection tests | 42 |
| **Total test executions** | **2,483** |

All selected groups finished without failures, skips or cancellations. The random run used 25 independent seeds from 301 through 325 with 400 operations per seed. Those 10,000 operations are inside the 27 checks. The scale group included a 20,000-game library, a 5,000-game follow-up report and concurrent requests. Lint, type checking and the bundled engine hash check passed. Twelve web files in the rebuilt bundle matched the checkout byte for byte. Eight screens were checked for horizontal overflow at 320, 375 and 1240 pixels.

## Boundaries

All tests used isolated libraries. Local TCP listeners were unavailable, so HTTP and connection fixtures used in-process streams. The browser test verified the requested download filename, version and every byte from its URL. The browser bridge canceled the separate operating-system save on both the original and revised HTTP links. A normal browser save to disk remains unverified. The iPhone checks used the bundled engine and browser simulations. Physical devices, the installed browser’s full offline restart, live providers, Unraid and deployment were outside this run. Legacy answers from before an account had already been replaced cannot always be attributed to an original account from numeric IDs alone.
