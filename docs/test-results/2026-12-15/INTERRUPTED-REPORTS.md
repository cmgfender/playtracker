# Missing polls and interrupted manual saves

December 15, 2026 · isolated synthetic data, Node 26

## What happened and what changed

- Steam seed 1821 lost a day of play, reporting 39 instead of 40. A 230-minute game ended shortly before the sync, with the last presence poll still showing it open. The platform supplied the duration on exit. Vestigo split the session into 150 minutes and an earlier 80 minutes, losing the following morning. Prefer a continuous sitting when both edges of the observed activity agree with the launch and the newly credited time.
- Xbox seed 1845 gained a day the person had not played. Missing closing polls left only 60 minutes of observed time for a 69-minute session. Vestigo moved the start into the prior day. Use a close platform end timestamp to cover the shortfall without going beyond the provider’s time, the current clock, or another observed game.
- The cautious recovery after a missing receipt left the person unable to retry an explicit database error. Check the submitted time in live manual sessions after an HTTP 500 with an error body. Keep the game and note ready for a retry only when a complete response rules out that play. An unreadable reply, lost connection, possible match or failed check still directs the person to Sessions. No automatic resubmission.
- The phone browser tests tried to use the native app’s always-visible Add game button in mobile Safari. Test the web path through the plus menu and the native path separately.

## Checks

Three of four new placement cases failed before the change. All 11 placement checks then passed. Both original seeds passed across the three platforms with live tracking on and off. All 95 local save and client checks passed. A separate test upgraded ten server revisions with two active sessions and one retired session each, rotated the password five times, removed and recreated it and verified sign-out on restart. All ten passed.

Use `STRESS_TZ=America/New_York STRESS_SEEDS=1821,1845 node --test test/stress-history.test.js` and `node --test test/history-placement.test.js test/combined-play.test.js test/server-start.test.js test/offline-browser.test.js test/phone-*.test.js`. The browser suite also checks a refusal before commit, an error after commit and an unavailable verification request. Day estimates without any live observations remain a separate limitation.

## First play credited late

The original 600-case run finished with 597 passes. Steam seed 1894 reduced a 13-day streak to 11 when the provider returned zero twice before crediting an observed 218-minute session. Only games with a positive earlier total were checked for delayed credit. A known zero now starts the search at the first observation of that title, excludes previously linked sessions and retains the existing seven-day bound.

The zero-total case failed before and the positive-total control passed. After the change all 13 placement tests and the 18 replays of seeds 1821, 1845 and 1894 passed. The three histories run with and without live tracking on Steam, Xbox and PlayStation. The complete sweep uses seeds 1801 through 1900.
