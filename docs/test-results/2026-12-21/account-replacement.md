# Account replacement and missing copies

December 21, 2026 · Vestigo server 1.0.14 · Node 26.15.1

## Reproductions and fixes

- A game with 3 hours from one tracker and 10 from another kept its game ID after unlinking the second account. A newly linked tracker reused the old entry number and reported the same 10 hours. Saving a pending exclusion took the visible total from 13 hours to 3. Direct split, move, hours and chart placement requests could target the replacement too. Both records were still present in the exclusion case.
- The detail and history responses now identify the copy, its account, its hours and its history together. An old request conflicts if these changed, even when the title and total still look identical. Changes only to a sync timestamp do not invalidate a review. A failed save in the copy dialog offers a fresh review. Corrections in Librarian check the same evidence before the preview and on save.
- A missing game could come back while its Checkup warning stayed open. Checkup now checks the absence and the selected copy again. The game view previously showed just the first warning for multiple missing copies. It now shows each account. Search and confirmation include the source account. Reviewing one copy preserves the others and a later absence gets a fresh review.
- A stale batch could mark every copy as reviewed even after one returned. Each selected copy must still be listed before any answer is written. Resetting duplicate dismissals no longer clears Checkup answers. Undo restores the selected warning.

## Verification

Before the guards, all ten direct replacement cases failed. Both original browser reproductions showed 180 minutes after an old exclusion. After the fix both preserved 780 minutes, then allowed a deliberate exclusion on the current tracker. Six further cases exposed the stale or missing Checkup warnings.

For the 1.0.14 candidate, 1,157 focused tests passed with no failures or skips. Lint, type checking and the Unraid template XML check passed.

| Area | Passed |
| --- | ---: |
| Accounts, copy edits, history and Librarian | 782 |
| Library, history, same play, playthroughs and Librarian workflows | 297 |
| Browser workflows on desktop and phone layouts | 78 |

These totals include 22 new account API cases and 8 new browser cases. The local runs used disposable libraries and in-memory HTTP connections. Four lost-reply cases initially tried to open a blocked localhost socket. The local test adapter was updated to deliver those requests to the same server before dropping their responses. The complete browser selection was rerun. Phone layouts exercise the web interface, without a physical iPhone.

Refresh open browser tabs after upgrading. The checks on a selected copy require a client that sends the new version. Existing direct API calls without it remain compatible. Existing game-wide Checkup dismissals are preserved because they have no per-account selection to recover.

## Focused rerun

```sh
node --test --test-concurrency=1 test/copy-reconnect.test.js test/suite/ui-e2e-copy-reconnect.test.js
```

With Chromium available the focused run covers 30 cases. Check for skips before relying on the result.
