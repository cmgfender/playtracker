# Restore a game first seen late

On #675 at e75f6f9 the helper test retained the presence rows. An actual restore clears them. A game with 34 credited minutes and 25 observed minutes therefore kept its old start even though the backup showed when it had been seen. Both schema 28 and 29 backups reproduced the problem through the restore API.

The saved observations now inform repairs on a temporary working copy before preview and confirmation. A current archive without repair candidates needs no additional working file. The source remains untouched. Old presence stays out of the live database. The repair requires the same account and game, and respects a moved session.

- The preceding game ended four minutes before the observed start. Both real restore paths now use those four minutes and preserve all 34 credited minutes. Repeating preview reports no additional change. Both original backup files remained byte-identical and no partial files remained.
- 43 tests passed on the branch. With #663 included, 45 passed in the same two files, including forecasts and older console labels. The totals overlap.

Local checks used Node 26.15.1 and disposable SQLite databases.

```sh
node --test test/restore-older.test.js test/old-times.test.js
```
