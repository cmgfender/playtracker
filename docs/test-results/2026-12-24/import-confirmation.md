# Confirming a file after a library change

24 December 2026 · Reviewed against [#505](https://github.com/cmgfender/playtracker/pull/505) at `801d8211`.

## What went wrong

A review compared the file, game counts and minutes. A fresh preview of a different library could produce exactly the same numbers. The earlier approval then remained usable even after a restore or a change to the copy receiving the play.

- A synthetic N64 copy of GoldenEye 007 was deleted and replaced with the Xbox version, reusing its number. The old confirmation added the N64 note and two hours to the replacement game.
- A console correction or reassignment of two copies could also leave the totals unchanged. The same thing happened if the correction arrived during the safety backup.
- Restoring a different one-game library with the same total still let the old review add a game there.

## Fix

Keep the library identity and the selected library's game, copy and account state with the preview. Capture that state under the preview's write lock. Check it before starting the safety copy and again in the transaction that would save the import. The extra SQLite triggers exist only on the running connection. No migration, stored file contents or scan of all sessions is required.

A successful restore, a replacement or a change in copy or account identity requires another preview. A cover download, an achievement count update, another preview, a failed safety copy and a rolled-back restore all leave an otherwise unchanged preview usable. An external database commit is treated conservatively and needs a fresh review.

## Checks

`node --test test/backup-concurrency.test.js test/import-confirmation.test.js test/restore-older.test.js test/suite/restore-sync.test.js`

Of the same 110 checks, 90 passed on the original combined branch and 110 passed on the corrected branch. They cover imported files from five routes or formats, reused IDs, two tabs, failed or interrupted recovery, repeat confirmation and a fresh review after a refusal.

Two additional phone-width browser scenarios for server and on-device modes checked that the pasted file remains available, “Preview again” makes no change and Cancel leaves playtime unchanged. All libraries and account records were synthetic.
