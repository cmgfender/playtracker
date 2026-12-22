# Duplicate decisions across windows

December 21, 2026 · Local candidate based on Vestigo 1.0.13 (fab3c66) · Node 26.15.1

## What went wrong and what changed

- In two windows, keeping both copies in Librarian and then clicking an older button in Duplicates reduced a 20-hour total to 10 hours. Both records were still stored. Each suggestion now carries a version of the copies shown. The server checks it again before applying the change. A conflict leaves the library untouched and refreshes the list.
- A new provider reading could change the recommendation while a preview was open. The same protection now covers decisions, merges, splits, exclusions and dismissals. Keep and Later also check which decision was visible. Editing an unrelated game leaves the suggestion usable.
- A hidden game could still be flagged as counted twice. The comparison now excludes hidden games.
- With 10 hours imported and 1 hour 1 minute synced, the shorter total was selected by default. Unequal totals now show exact minutes, require a choice and stay out of bulk fixes. Excluding a live copy explains what happens to future play.
- Some older groups offered to subtract hours for a remaster, sequel, demo or different release. Overlap checks now compare release and title evidence. An Xbox Series X|S suffix no longer triggers a split by itself. A browser check verifies both a matching PC copy and a separate HD edition.
- A dismissed edition comparison could disappear without a way to reopen it. Reopening could also clear newer decisions or decisions about hidden games. The count now includes editions. The updated page restores only the listed comparisons, and prompts for a refresh when another window changed the list.

## Verification

The first 22 regression cases failed before the first guard. Further passes reproduced the edition, unequal total and restore cases independently. All 48 decision API cases and 10 browser cases in the new files passed across the server and phone configurations.

The final run recorded 2,556 passes, zero failures and one skip. This covers 829 core checks, 942 sync and history checks, 9 hardening checks, 606 bundled phone engine tests, 42 connections, 101 Chromium cases, 11 replay checks and 16 randomized checks. Lint and type checks passed. The streaming response cap passed after replacing a buffering HTTP fixture with a streaming one. The actual ownership change requires root and was skipped. Two supplementary simulations used real temporary links with mocked ownership calls. Separately, 27 Mac JavaScriptCore checks and restart after Undo passed.

All libraries were disposable. The phone checks used the candidate engine on a Mac and browser views at phone size. Physical devices, installed apps, real account syncs and production data were outside this pass. Older clients using direct edits without review information keep the previous API. Load the updated client to use the new protections.

## Focused rerun

```sh
node --test --test-concurrency=1 test/duplicate-review-races.test.js test/suite/ui-e2e-duplicate-races.test.js
```

The browser cases require a working local Chromium installation. Check for skips in the summary.
