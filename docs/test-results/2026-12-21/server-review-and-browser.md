# Reviewing changed playtime before saving

December 21, 2026 · Local follow-up to [playtime and sync recovery](server-hours-followup.md) · Node 26.15.1

## Reproduced problems and corrections

| Scenario | What went wrong | What changed |
| --- | --- | --- |
| Preview “two different plays” and leave it open | The preview promised 70 hours. A later sync changed the saved result to 80 hours. A newer import changed it to 85. | The game page and review list now supply a version for that exact question. The client sends it for preview and save. A changed question returns a conflict and the sheet offers “Review latest hours”. Unrelated edits leave it usable. |
| Edit a manually entered play after previewing the match | Another window could still confirm the previous choice after a 40-hour play became 32 hours. | Check the current hours, dates, account and platform of the pair before saving. A new review can still be approved. |
| Decide which hours to keep after a correction | A choice could describe the source total without the user's saved edit. | Use the same calculation for the corrected account, corrected file and current total on the server and in the choice labels. Show hours and minutes, including non-hour adjustments. |
| Exclude a copy while a question is open | A stale answer put 3,000 minutes back into a zero-minute library. | Remove excluded copies from both lists of open questions and reject submissions for them, even from older clients. Including the copy again restores the pending question. |

These checks are local. Existing clients that omit the optional version still receive the checks for an already answered or excluded copy. They need the updated interface to reject a changed, still-open question by version.

## Test findings

- The first local HTTP adapter passed a body through on HEAD. Node normally suppresses it. The health check and the larger set of 423 checks passed using Node's request and response parsers over paired memory streams. No product HTTP change was needed.
- The six-month simulation awarded an entire minute to the day it started on, even when only 15 seconds preceded midnight. Its reference now uses actual elapsed seconds. New examples cover a 15/45 split, exactly midnight, and 23- and 25-hour days. The original thresholds remain unchanged. The daily difference was 0.00% for Xbox, 0.03% for Steam and 0.02% for PlayStation in the corrected simulation. No individual day differed by a full minute. No lifetime minutes were lost. Estimated dates before tracking still depend on the evidence available.
- The original Chromium test could not launch here. macOS denied the browser's process registration and the session also denied opening a loopback port. Direct response checks passed for all 12 paths. The control tests exercised the real game and correction modules using simulated controls. Browser enforcement, layout and navigation still require the Chromium run.

## Verification

Test groups overlap and should be read separately. All completed groups below passed without skips.

| Local group | Result |
| --- | --- |
| Combined server and shared engine suite, repeated from a clean archive | 2,504 passed |
| Additional application checks | 498 passed |
| Additional history, performance, provider and API checks | 225 passed |
| Settings, imports, accounts and review through Node HTTP | 423 passed |
| Overlap and playthrough tests | 81 passed |
| Four simultaneous answers per decision, including Undo and Redo | 48 scenarios passed |
| Account decisions after database reopen, repeated import and new play | 72 scenarios passed |
| Simulated controls with stale previews and stale saves | 8 cases passed |
| Random operation runs | 40 histories of 220 operations before the latest fixes and 55 histories of 260 operations afterward |
| Six-month simulation and calendar boundary checks | 16 passed |

The test runs used disposable databases and synthetic accounts. Network listeners, live providers and physical devices were outside these results. Source and type checks passed.

## Focused reruns on a Mac with local sockets and Chromium

```sh
node --test test/suite/{same-play,playthroughs}.test.js test/{world-days,longrun}.test.js
node --test --test-concurrency=1 test/suite/{ui-csp,ui-e2e-fix-preview}.test.js
```

Require a nonzero browser pass count and zero skips before marking the browser group complete.
