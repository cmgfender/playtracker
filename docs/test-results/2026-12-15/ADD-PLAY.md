# Add play as one action

December 15, 2026. Follow-up to the uncertain save checks in [Phone save](PHONE-SAVE.md).

## Reproduction

Enter one hour one day and two hours the next. Separate previews showed 60 and 120 minutes. Stopping between the two writes and reopening the package left only 60 of 180 minutes. Repeating the sentence could double the first session. The older multi-play form also named Oblivion Remastered when a remembered 2006 Xbox 360 play went to the original.

## What changed

The sheet sends a combined entry to a dedicated route in both modes. The route validates at most 40 parts and uses one preview, one SQLite transaction and one change in Recent fixes. Single sessions and history-only entries retain their existing routes. A newer client cannot send a request that an older server would partially accept. New named eras remain a separate preference. A lost receipt leads to review before retry. A second deliberate entry is still possible.

The confirmation names the game that actually received a remembered play. If both original and remaster receive play it describes the time across both. The preview still shows each game separately. The two records keep their own notes, dates and playtime.

## Verification

- 22 combined-entry tests passed. The 579 passing tests in the local group included those 22 plus previous releases, corrections, typed durations and restore. Coverage includes an abort in the second insert, invalid dates, wrong and stale games, the day before GoldenEye launched, 2–40 parts, a win and continued play, and Undo followed by Redo after restart. The Oblivion test checked 300 minutes on the original and 45 on the remaster.
- The local Mac cannot bind the loopback listener. Stopped that attempt and re-ran 254 checks with a disposable test transport calling the server request handler directly. The normal CI workflow tests through HTTP and Chromium with the original harness.
- In the paired local iPhone engine, all eight child process interruption checks passed. With a process killed after the first session insert neither row survived. Killing after commit left exactly 60 and 120 minutes after another launch and two account reports. The library passed SQLite integrity and foreign key checks.
- Reproduce locally with `node --test test/combined-play.test.js`. Run `node --test test/suite/ui-e2e-phone-save.test.js` with Chromium available for the UI scenarios, including missing replies, invalid JSON, the full preview, Undo and Redo.
