# Older session moves through a running sync

The new move marker stores a session's previous times. An older saved row has only the word `moved`. The backup check accepted both, but the live Xbox sync only recognized the new form. A moved hour that overlapped the next report became a two-hour session and lost its chosen end time. Total minutes stayed the same.

Honor both markers while attaching new minutes to a live session. Only the newer form supplies a clock that can be matched when the player puts a session back by hand. The patch makes no changes to existing rows.

All four cases (6, 15, 30 and 60 minutes earlier) failed before the change on #714 and in the combined checkout. Each exercises the edit route, stores the old marker to represent an upgrade, then runs the next presence and playtime reports. The checks verify the chosen times, note, separate hour and 720-minute account total. The existing cases cover small trims, a move back to the original clock, and Undo.

On Node 26.15.1 the focused set passed 190 tests on the branch and 300 with other pending changes. These totals overlap. Both changed files passed lint. Local requests used in-memory HTTP streams and synthetic library data.

```sh
node --test --test-concurrency=1 test/{moved-session-stays,session-corrections,session-replay,homeassistant-play,retold-play,sync}.test.js
```
