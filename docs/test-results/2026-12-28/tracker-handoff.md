# A tracker and a platform report the same game

Checked against #653 at 4c963bd9. These are synthetic accounts. All seven new cases reproduced problems on that revision.

- Two Home Assistant sensors each recorded 45 minutes. One Steam report took both sessions away. A report can now replace at most one suitable session. The closest start and end win. A tie leaves both originals available, so the total may include duplicate play until reviewed.
- Steam reported 23 minutes of a 45-minute sitting. The older rule accepted half as proof and removed the longer record. An incomplete counter must now be within the existing two-minute rounding allowance to replace a longer record.
- A new account had 539, 540 or 542 minutes against 545 tracked minutes. The first five-minute sitting lost its note or minutes. A small difference can now come only out of untouched sessions. Every recorded sitting must still fit, including the full duration of any with notes or edited times. If that is impossible the copies stay separate.
- Linking Steam after two Home Assistant accounts played the same game at once transferred one person's play to Steam with a 45-minute total and both people's play with 120 or 3,000 minutes. All three cases failed on b089e087. A total alone no longer takes over play for a game recorded by multiple accounts on the same tracker service. Original account ownership survives the next sync. These totals may still need a person's review for duplicate minutes.
- Undo restores the original minutes, note and date. Normal close matches still count once.

All 16 cases in `test/retold-play.test.js` passed. Another combined run passed 70 cases across the changed test files from #647, #648, #653, #662 and #663 with both follow-ups. A later combined run including #625, #643, #685 and the other sync and restore fixes passed 1,464 checks. It included a timing sweep of 2,844 sensor combinations. The #625 and #653 changes add code in the same place in sync.js. Keep both LEAVE_TO_SOURCE and pendingSensorPlays when combining them. Counts overlap. Local checks used Node 26.15.1 and in-memory loopback streams.

```sh
node --test test/retold-play.test.js
```
