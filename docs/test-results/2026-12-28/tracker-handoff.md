# A tracker and a platform report the same game

Checked against #653 at 4c963bd9. These are synthetic accounts. All seven new cases reproduced problems on that revision.

- Two Home Assistant sensors each recorded 45 minutes. One Steam report took both sessions away. A report can now replace at most one suitable session. The closest start and end win. A tie leaves both originals available, so the total may include duplicate play until reviewed.
- Steam reported 23 minutes of a 45-minute sitting. The older rule accepted half as proof and removed the longer record. An incomplete counter must now be within the existing two-minute rounding allowance to replace a longer record.
- A new account had 539, 540 or 542 minutes against 545 tracked minutes. The first five-minute sitting lost its note or minutes. A small difference can now come only out of untouched sessions. Every recorded sitting must still fit, including the full duration of any with notes or edited times. If that is impossible the copies stay separate.
- Undo restores the original minutes, note and date. Normal close matches still count once.

All 13 cases in `test/retold-play.test.js` passed. Another combined run passed 70 cases across the changed test files from #647, #648, #653, #662 and #663 with both follow-ups. Counts overlap. Local checks used Node 26.15.1 and in-memory loopback streams.

```sh
node --test test/retold-play.test.js
```
