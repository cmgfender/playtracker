# Restore a game first seen late

On #675 at e75f6f9 the helper test retained the presence rows. An actual restore clears them. A game with 34 credited minutes and 25 observed minutes therefore kept its old start even though the backup showed when it had been seen. Both schema 28 and 29 backups reproduced the problem through the restore API.

The saved observations now inform repairs on a temporary working copy before preview and confirmation. A current archive without repair candidates needs no additional working file. The source remains untouched. Old presence stays out of the live database. The repair requires the same account and game, and respects a moved session.

- The preceding game ended four minutes before the observed start. Both real restore paths now use those four minutes and preserve all 34 credited minutes. Repeating preview reports no additional change. Both original backup files remained byte-identical and no partial files remained.
- 43 tests passed on the branch. With #663 included, 45 passed in the same two files, including forecasts and older console labels. The totals overlap.

Local checks used Node 26.15.1 and disposable SQLite databases.

```sh
node --test test/restore-older.test.js test/old-times.test.js
```

## Damaged copies during the new time check

The Node 22 run rejected a damaged file with the wrong explanation. Looking up old session times before checking the file could show a free space warning for unreadable data. I reproduced the flipped bytes case on Node 26, then reproduced the same message for a non-database file and a current copy missing the presence table. The restore refused all three.

Read the version, time repair evidence and preliminary integrity checks through the same error handler as the rest of preview. Unreadable copies now report an integrity failure. Working file creation still has its own error. Two regression cases check the wording, lack of a confirmation token, unchanged backup and active library after restart. The existing flipped bytes assertion is unchanged.

On Node 24.24.0 and 26.15.1, all 97 checks passed on the focused branch setup and all 99 passed with the other changes combined. These runs overlap. Local HTTP used paired streams. Both changed files passed lint.

```sh
node --test --test-concurrency=1 test/{restore-older,old-times,impossible-values,backup-digest,backup-concurrency}.test.js
```
