# Moving a session while its game is running

Checked against #648 at f7134edd. Shifting both boundaries earlier by 6, 30 or 60 minutes still allowed the next counter update to overwrite an edit. All three moves reproduced the bug with a synthetic Xbox account. The original and edited intervals still overlapped or touched.

When both endpoints of a tracked play move together by more than the existing five-minute allowance, the edit is recorded on the session. A continuing play gets its own row. Shifting the start alone, adjusting by five minutes or undoing the move before sync keeps the original continuation behavior. No schema change or rewrite of previous edits is involved.

All eight tests in `test/moved-session-stays.test.js` and thirteen additional shift distances passed. Another combined run passed 70 cases across the changed test files from #647, #648, #653, #662 and #663 with both follow-ups. Counts overlap. Local checks used Node 26.15.1 and in-memory loopback streams.

```sh
node --test test/moved-session-stays.test.js
```
