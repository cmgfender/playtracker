# Restoring a library while work is in progress

December 21, 2026 · Vestigo server 1.0.13

[Playtime and sync recovery](server-hours-followup.md) · [Review controls](server-review-and-browser.md) · [Reconnect, import and Undo](import-decisions-and-undo.md)

## What broke and how it changed

| During a restore | Observed behavior | Correction |
| --- | --- | --- |
| History and achievement reads were pending | A late reply could mark a restored game as checked or rewrite its evidence. The game and account IDs can be identical across a restore. | Check that the same library is still active before using a reply. Clear per-entry retry counts and let fresh reads start immediately. An older task finishing cannot remove a newer one. |
| A cover search or Now Playing poll was pending | Old art could replace the saved cover. A stale poll could put a game back in Now Playing. Cached status survived even though the restore cleared live play. | Retire old lookups, retries, polls and presence state after commit. Keep sign-ins, active token renewal, request counts and rate limits. |
| Automatic matching or a manual edition change waited on IGDB | A match could be saved after restoring the identical game. Add a Play could show choices for a replaced game. | Discard stale searches and matches. Ask the user to reopen the current game when the library or edition changes. |
| A large history update yielded between batches | It could continue with a list of entries and daily loads from the previous library. | Stop before the next batch and tell the user to restart the history update. |
| A Yamtrack export started before restore or during the safety copy | The previous export could mark a game as sent in the restored library. | Check before starting and again inside the replacement transaction. Wait for the export to finish and preview again. |
| The user only previewed, edited again, ran out of backup space or encountered a rollback | Current work must still be valid. | Only a committed restore retires existing work. The failure cases keep both the newer notes and the active read. |

## Verification

On Node 26.15.1 the previous local build failed 19 of the 27 new scenarios. Eight controls passed. The corrected build passed all 27, including both server and embedded configuration where supported, and all 20 existing IGDB race checks. The local tests used disposable SQLite files and simulated providers. Requests used Node HTTP over paired in-memory streams. Embedded configuration exercises shared code without a physical phone.

Four separate synthetic upgrades from 1.0.9, 1.0.10, 1.0.11 and 1.0.12 resumed partial Xbox imports. Each started with 828 titles saved and 177 queued. Two passes recovered all 1,005 titles. Checks covered 47 personal records, 657,832 minutes, rejecting a stale confirmation, restarting, syncing again, and previewing the original backup. These checks used an in-process request adapter.

Run the focused tests from the repository root with Node 26.

```sh
node --test --test-concurrency=1 test/suite/restore-sync.test.js test/igdb-races.test.js
```

The release workflow runs the full suite with Chromium on Linux. Earlier local browser limitations are recorded in the linked test notes. Upgrading cannot reconstruct previously lost records. Keep existing backups.

## Browser follow-up

The first Linux Chromium run caught a missing confirmation for linked accounts in the import preview. Replaying its CSV with three readable rows and a blank title also exposed an incomplete repeat receipt. The preview now confirms unchanged linked hours only when no linked total increases. A complete repeat with a skipped row reports how many readable rows were already present and keeps the skipped row visible. A partial repeat that adds time still reports the increase.

Two new Settings tests failed before the change. All 114 focused import and review checks passed locally after the correction. The browser test still verifies the actual game totals, notes, ratings, duplicate count and a second import with no library changes.
