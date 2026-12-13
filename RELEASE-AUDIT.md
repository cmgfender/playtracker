# Vestigo and Playtracker development handoff

This branch extends 9c12f8a. It contains server, embedded engine source and browser changes. It does not require a schema upgrade or modify any deployed library. Vestigo iOS references this server through a separate review branch. Factrack is a separate product.

## Operator checklist

1. Record the installed revision, library totals, linked accounts and current backup location. Make a verified offline copy using a SQLite-aware tool. Keep it outside the automatic rotation. Do not copy only the main database file while WAL writes are active.
2. Install this revision on an isolated instance with the supported Node release and locked dependencies. For on-device testing rebuild the iOS engine from its pinned server. Use disposable test accounts and separate data directories.
3. Verify the backup directory permits creating, renaming and linking files on the server. A failed recovery snapshot prevents the corresponding operation. The single-writer on-device bridge uses its native rename operation.
4. Run the exercises below. Confirm the totals on game pages, the lifetime view and charts after restart. Recheck a large restore preview with a realistic library before a production rollout.
5. Before rollback preserve new edits separately, stop the candidate and return to the parent revision with its matching engine. Older versions may omit numeric-suffix backups from their lists. Keep those files intact. Use the matching candidate to preview them. Do not replace a live database with an older file without reconciling subsequent edits.

## V-01 — Linked changes

Librarian records transfers in the correction journal. A transfer reverses a source debit and removes or restores a separate playthrough. Undo and redo check the affected entries, including the destination, before changing them. A mismatch or an unexpected net change in counted minutes aborts the transaction with HTTP 409.

Start with A, B and C at 240 minutes each. Move 90 from A to B and 60 of those from B to C. The total stays at 720. Undoing the first move must fail. Reverse the second, then the first. Restart and confirm 240 per title. Repeat with a correction from 90 to 150 on the new destination. The first undo must leave the corrected 540-minute two-game total alone.

If a later edit makes an older undo unsafe, undo the later correction first. If sync changed the entry or history expired, compare the current totals with a verified recovery point and use a new previewed correction. For older affected libraries, follow the transfer review below.

## V-02 — Recovery copies

The first import or major correction in a second retains the existing vestigo-before-import-YYYY-MM-DD-HHMMSS.db format. Additional copies use a six-digit suffix such as _000001 before .db. Unique temporary files are checked with SQLite quick_check. The server publishes a completed copy using a no-replace link. The browser recognizes both name formats. The newest three pre-import copies rotate separately from scheduled backups.

The test freezes the clock, makes two successive batches, then previews both snapshots and checks for distinct totals. Concurrent imports already in progress can still share their original pre-import snapshot. A failed copy must be resolved before retrying.

## V-03 — Restore preview

In Librarian → Restore points, preview the selected copy. The comparison includes title, counted minutes, notes, rating, status, favorite, hidden state and milestone dates. Session and achievement changes are compared in bounded pages, and changed review decisions are counted separately. Examples include the affected fields for up to five games. The response omits personal note text. Record changes can include regenerated IDs. This is a replacement of library records, not a selective merge or a complete metadata diff.

A confirmation token expires after five minutes and becomes invalid when the library or backup version changes. The operation saves a separate recovery copy, preserves current accounts, sign-ins and settings, and clears obsolete corrections and presence. Check the recovery filename before closing the result. If an unintended restore occurred, stop further edits and preview the safety copy.

## V-04 — Exact matches

The exact-ID regroup operation can now merge multiple sources into a shared target in one journal entry. Its preview and grouped undo use the same rules. The exception is confined to server-generated exact matches. Manually submitted overlapping batches remain rejected. The existing limit of 50 corrections still applies. Verify three titles with one matching IGDB ID produce one title and undo returns all three.

## V-05 and V-06 — Charts and performance

The separate Vestigo iOS branch corrects the lifetime chart's VoiceOver window. The server selects the first two monthly leaders in one pass instead of sorting the entire month. It retains all rows for the closing quarter and breaks ties by game ID. Game detail only scans the first ten annual positions for the top-ten result. Library-wide cache rebuilds still occur after edits. CPU competition can still affect response times.

## Reproduction commands

Use Node 22 with the required built-in SQLite support. Install the project's locked dependencies and Playwright browser before running the browser tests.

```sh
npm run lint
npm run typecheck
node --disable-warning=ExperimentalWarning --test test/library-corrections.test.js test/showcase-charts.test.js test/backup-digest.test.js
node --disable-warning=ExperimentalWarning --test --test-concurrency=2 test/*.test.js test/suite/ui-e2e-{librarian,fix-preview,stats-backups}.test.js
node --disable-warning=ExperimentalWarning --test --test-concurrency=1 test/suite/library.test.js test/suite/sessions-stats.test.js test/suite/history.test.js
SERVER_DB_TIMINGS=1 node --disable-warning=ExperimentalWarning --test --test-name-pattern='scale: 20k games' test/suite/server-db.test.js
```

For a complete pre-release pass also run the project's full test command in a sufficiently provisioned environment. Use a disposable environment for the ownership test that requires root.

## Verification record

The final focused corrections suite passed 29 tests. Lint and type checking passed. The isolated scale suite passed all 15 tests on 20,000 games and 200,000 sessions with the original five-second response budget. Year in Review took 1.280 seconds, game detail 1.623 seconds and game detail after an edit 1.526 seconds. These are measurements from the review environment, not service guarantees.

A second scale run alongside a CPU-intensive statistics suite passed 15 of 15. The same three requests took 1.892, 2.405 and 2.330 seconds. The library, sessions/statistics and history integration run passed 340 of 340. The broader top-level and selected browser run passed 958, failed zero and skipped one ownership test requiring root. This included Librarian in server and iOS browser modes. The later extra destination-edit regression was included in the 29-test focused run. These runs overlap and should not be added together. The entire browser and platform matrix was not rerun.

## Reviewing historical transfer errors after 6137642

Librarian shows Review transfers when a retained single transfer conserved time but its undo incorrectly changed the total after a destination adjustment. No automatic data migration runs. Open Review repair and compare the lifetime totals. Cancel leaves the library alone. Save copy and repair reinstates the state immediately before the faulty undo, including the subsequent adjustment. The recovery filename appears in Recent fixes. Compare the recovery copy before restoring it, since a full restore can discard later work. Ordinary undo is disabled on this repair.

The changes endpoint returns repair information on flagged rows. POST /api/v1/changes/{id}/undo?dry_run=true returns before, after and an opaque version. Send that value as the repair field to the same POST without dry_run. The most recent preview is valid for five minutes on the same instance. A different preview, changed data, expired token or restart requires a fresh preview. A failed recovery snapshot prevents the repair. A transaction checks the resulting total and rolls back on mismatch.

If later corrections touch the games, a source differs or an ID is reused, compare recovery points instead. Missing journal evidence, multi-action operations and ambiguous cases cannot be reconstructed reliably. The absence of a flag does not certify the history. Preserve the original database and reconcile a copy against known totals before changing anything.

A disposable database from the earlier engine reproduced 780 minutes instead of 720. In Chromium, cancellation retained 780 and confirmation recovered 720 in both server and iOS web modes. The bundled engine also restored 720. The automated fixture additionally checks a later source edit, a blocked backup location, stale preview, note preservation, recovery preview, replay and restart. All 50 focused correction, backup and chart checks passed with localhost access. Both Librarian browser checks passed again. Lint and type checking passed.

The expanded run passed all 1,138 non-UI checks and 191 additional browser checks. The primary browser run passed 74 of 77 under concurrent load. A literal arrow was replaced with plain text. That style check and two timing misses passed in isolation without changing thresholds. The 3,000-session screen took 1,025 ms for initial rows and at most 256 ms per additional page in isolation. Performance under contention remains variable. The final 52 focused checks include two repeatable Chromium tests using a simulated 480-to-420 correction. These counts overlap.

With Node 22, dependencies and Chromium installed, run the focused set with `node --test --test-concurrency=1 test/library-corrections.test.js test/backup-digest.test.js test/showcase-charts.test.js test/suite/ui-e2e-transfer-repair.test.js`. Check that the two browser cases ran without skips. Run the complete integration directory with `node --test --test-concurrency=1 test/suite/*.test.js` on an idle machine.

## Beta follow-up from 5a8d1ac

- Librarian caches a single scan for up to a minute per revision. Review labels distinguish evidence from potential matches. Missing release dates are flagged. An apply request repeats the preview check inside the transaction after backup. Edit a session date without changing minutes between preview and confirmation. Expect the old preview to be rejected.
- File databases undergo SQLite quick_check before migration. Recovery snapshots are checked, and numbered conflict copies remain visible. Restore comparison includes metadata, entries, snapshots, grouping and feedback. Test a metadata-only change and a same-second pair of backups. Check the affected counts without exposing private values.
- Capped sync cleanup now shares the guarded transaction. A failed apply must preserve missing flags. Filtering Sessions clears hidden selections. Failed reads offer retry. Day grouping takes a single pass per page. Test a selected row, filter change, forced read failure and retry before attempting a bulk edit.
- Filtered streak calculations now look up play days by session ID. SQLite previously scanned the date index for each qualifying session. No schema migration was needed. On 600 games and 30,600 sessions, cold all-time records plus session lengths took 26,481 ms before and 291 ms after for Steam, 21,227 ms before and 216 ms after for PSN. This is a local comparison under variable load. The speed suite now checks both platforms against the existing limit.

### Verification

The broad non-browser run passed 2,011 tests with one root-only filesystem test skipped. The separate database suite passed all 80. Focused checks during development included 80 sync, backup, correction, engine and browser cases, three Sessions UI cases and seven speed tests. Counts overlap. The broad run preceded the last edits. Focused suites were rerun for affected paths. ESLint and TypeScript passed.

Run `node --test --test-concurrency=1 test/speed-facts.test.js test/sync-failures.test.js test/backup-digest.test.js test/library-corrections.test.js test/suite/server-db.test.js` with Node 22. With Chromium installed add the browser suites listed above and test/suite/ui-e2e-batch5.test.js.

Run `node scripts/check-large-library.js` with free temporary disk space. The script creates an isolated database, checks rollback, reopens, reconciles every entry, checks foreign keys and removes its scratch directory. The test retained 100,000 games, 1,000,000 sessions and 60,000,000 minutes. Reopening took 5.41 seconds under load. This exercises database integrity only. It does not simulate a million-row browser, sync, rollup rebuild or device launch.

Under concurrent CPU profiling, navigation and first Sessions paint missed their budgets (1,513 ms for first rows against 1,500 ms). All four checks passed after the profiler stopped with unchanged thresholds. First rows took 983 ms and the slowest additional page took 220 ms. Treat responsiveness under load as an open risk.

## December 13, 2026 · Mac regression run

Node 22.24.0 on macOS, using `node --disable-warning=ExperimentalWarning --test --test-concurrency=3 test/*.test.js test/suite/*.test.js`.

| Run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Before changes | 2,098 | 5 | 8 |
| After changes | 2,103 | 0 | 8 |

The logger check now requests the plain format it asserts even with LOG_FORMAT=json. The concurrency fixture retries only ECONNRESET during TCP connect. It still submits 300 calls together and requires 300 unique IDs and exact playtime. Rejected uploads get a bounded 200 ms window to discard pending bytes before responding. This prevents a connection reset from obscuring 401 and 413 on local clients. The 15 focused cases passed on three consecutive runs.

Browser journeys were unavailable because the browser process could not start in this session. The privileged filesystem case was also unavailable. Node reports eight skipped tests and no cancellations. The embedded engine passed 23/23 in an isolated build using this source. Vestigo's checked-in server pin remains unchanged.

## December 13, 2026 · iPhone offline recovery

The offline screen on iOS 27.2 exposed two issues. A header that moved 12 px above the screen produced a double minus in the IntersectionObserver root margin. The offline bar also used the left safe area on both sides, placing Retry under the system controls. Commit `b0c9389` clamps the measured bottom to zero before negating it and respects each horizontal inset separately.

Both new regression tests failed before the patch. After the patch, Node 22.24.0 passed all 28 focused checks with no skips.

```sh
node --disable-warning=ExperimentalWarning --test --test-concurrency=2 test/phone-layout.test.js test/sized-images.test.js test/api.test.js test/api-edge.test.js test/api-hardening.test.js
```

Vestigo iPhone `e7386f9` ran against an isolated HTTP listener using this checkout. Four of five server UI cases passed in `20261213-171520.Xcode`. After an immediate restart, the app asked for a password again. The same restart test had passed on the earlier server. This difference alone does not establish a server regression. The offline screenshot had no JavaScript error. The phone fetched the library after the listener restarted with no second login. Vestigo also supplies its own right padding for older servers. The simulator exercised the combined layout. The CSS regression covers Playtracker separately. The iOS repository still pins `7f91947`.

Immediate restart passed three more times with the same server. Vestigo `f46f0ff` passed all six cases together in `20261213-175322.Xcode`. A background, resume and relaunch check also passed with one login. The isolated sign-in loss remains unexplained.
