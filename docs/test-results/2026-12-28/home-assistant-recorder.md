# Recovering Home Assistant sensor history

December 28, 2026. Used Node 26.15.1, a synthetic recorder and disposable SQLite databases. No live accounts, histories or credentials were involved.

- An empty first reply lost a 45-minute game from 50 days earlier when recording came back. The recorder is now probed with one recent request while empty. On recovery the earlier game and a new 22-minute session appeared, with the shared 35-minute game counted once.
- An empty page after a populated one skipped a later 55-minute game. That sensor now waits for a complete read and shows a warning. A second sensor still contributed 40 minutes during the gap. The warning cleared on recovery.
- A 30-minute game spanning the missing boundary stayed whole and counted once on recovery. That control already passed.
- A reply naming an unrelated sensor was accepted before. It is now rejected without a write, and an ordinary retry imports the correct title.

All 41 checks in the four files below passed. A separate combined run with the pending presence, reporting, pairing and timer changes plus relevant edits from #598 and #627 passed 972 checks across 54 files without skips. The counts overlap. Local HTTP tests used in-memory streams.

```sh
node --test test/homeassistant-play.test.js test/homeassistant.test.js test/reporting.test.js test/two-devices-same-time.test.js
```

The original 366-day lookback and the recorder's own retention still apply. This change protects new reads. It does not reset existing accounts, rewrite earlier sessions or restore deleted recorder data.
