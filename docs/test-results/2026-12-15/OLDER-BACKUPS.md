# Restoring earlier releases

December 15, 2026. Local server handlers, SQLite and the iPhone bridge with synthetic data. Production and TestFlight were left alone.

## Finding and repair

All ten earlier server revisions could upgrade their active library. Six could no longer preview a backup made before that upgrade, including the November schema 14 copy. The restore handler insisted on identical database versions.

For a recognized older version, preview and restore now each build a private working copy, apply the shipped migrations and verify its contents. The selected file stays read-only. The confirmation must match the preview. A restore still requires compatible accounts, valid records and a separate safety copy. The preview explains why the original file is unchanged. A newer or invalid database is refused. The temporary database does not count as an edit for iCloud.

## Checks

- Ran the full upgrade test three times, including after tightening permissions and adjusting cleanup on temporary files. Each pass covered 10 versions × 10 sizes. All **100 cases** passed per pass. Source revisions were 8e43cd6, fdde228, 4e0c02d, cee25e7, 3df00cb, 517b159, 41b687b, 8e7ce7f, 73c6d62 and 3024ce7. Sizes were 1, 2, 9, 25, 101, 251, 501, 1,001, 2,001 and 5,001 games.
- Each case uses an earlier server implementation to create a library, sign in, import notes and sessions, and save a backup. After upgrading it checks retained sign-in, repeated import, new records, a restart, logout, blocked library access, fresh login, preview, restore, refusal of a repeated token, another restart, unchanged backup bytes, stale sign-out, the safety copy, database integrity, Unicode notes and exact totals. It calls Node’s request listener without a socket.
- All 30 schema checks passed, covering versions 1 through 25 and five refusals including a different linked account, a broken file and a newer schema. Initial fixtures had games without entries. Corrected those fixtures to represent a real manual copy. The broader local group passed 81 of 83. macOS refused loopback listeners for the two HTTP cases. Linux CI runs those cases.
- Separate Swift and JavaScriptCore tests on macOS exposed an existing path comparison bug when publishing the safety copy under /private/tmp. With the paired native fix, schemas 14, 21, 23 and 24 each restored and reopened 135 minutes in a new process. The native engine XCTest group passed 17 cases, including the unchanged edit counter during preview. The packaged JS tests passed 107 of 107. A first isolated test directory omitted the Swift bridge source. The complete package was retested after copying the missing fixture.

- Simulated a failure deleting a temporary copy after a successful restore. The original handler returned an error despite the committed change. The handler now reports the transaction outcome and logs cleanup failures. Stale iCloud working copies are also eligible for the existing hourly age check. A targeted test verifies an immediate sweep leaves the file alone, an older partial is reclaimed, the original remains byte-identical and the new library survives restart. The expanded recovery, migration and correction run passed 67 of 67.

## Reproduction

Run `node --test test/restore-older.test.js`. To repeat the cross-version check, supply trusted earlier source checkouts as arguments to `scripts/check-library-upgrades.mjs`. The script creates and removes its own temporary databases. For all sizes set `VESTIGO_UPGRADE_SIZES=1,2,9,25,101,251,501,1001,2001,5001`. This exercises migrations, sessions and library records. Real network transport and device storage pressure require separate checks.
