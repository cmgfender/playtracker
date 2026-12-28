# Home Assistant private link refresh

December 28, 2026. Node 26.15.1 with synthetic games, in-memory SQLite and a simulated clock. No live server or Home Assistant installation was used.

Before the change, both added cases failed. With a running timer and no other activity, Home Assistant would stop believing the game at minute 25. A five-minute retry also went unsent until another event or the half-hour round.

- A 65-minute timer now sends at minutes 0, 10, 20, 30, 40, 50 and 60. No extra sends were observed after idle, unlink or shutdown. A separate destination first sent at minute 30.
- After an HTTP 503, a four-minute check respects backoff. The check at five minutes sends the current game.
- All 34 focused tests passed. In a separate combined working copy with the concurrent presence, connection and setup changes, 182 Home Assistant, presence, timer and console checks and 187 additional reporting and sync checks passed with zero skips. Local route tests used in-memory HTTP. The initial larger process ended with status 137. The combined counts are from the completed single-file runs.

Run the focused checks with `node --test test/reporting.test.js test/homeassistant*.test.js`.
