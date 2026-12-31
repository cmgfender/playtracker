# GameTrack connection changes · December 30, 2026

A new profile read could join a request for the previous connection. Disconnecting and reconnecting the same username let a delayed rating or failure write to the new connection. A pending preview with no matches could also connect a profile after the player edited the username or left Settings.

Reads now share work only within one connection and library. Older responses cannot set a rating, post an error, clear newer work or continue fetching another list. An obsolete preview cannot start a settings write.

Eight deterministic cases failed on the old implementation. All 22 profile tests passed with the change. The wider run passed 200 tests including those 22, with zero skips. The form handlers were exercised with delayed responses for edits, navigation, switching settings panes and a normal connection. All four flows passed locally after the change. Lint and type checks passed. Phone and desktop browser coverage is included for CI.

```sh
node --test --test-concurrency=1 test/gametrack-profile.test.js test/suite/settings-system.test.js test/backup-concurrency.test.js test/backup-digest.test.js test/restore-older.test.js test/suite/account-inventory.test.js
```
