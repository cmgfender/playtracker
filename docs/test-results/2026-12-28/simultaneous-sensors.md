# Simultaneous Home Assistant sensors

Two people with separate Home Assistant accounts played Hades for 45 and 30 minutes. The account read second lost its sitting when both sensors started less than one second apart. The sitting was marked as seen, so a repeated sync did not fix it. A separate test had both players start and finish Control together. All eight new sensor-history cases combining the two games failed on #625 at b46dcf2c.

A pair of connections with known, non-overlapping sensor lists now keeps both sessions, including identical clocks. Put sensors watching one player together in a single account. A shared sensor or an empty list is insufficient to infer a second player. Other services keep their existing rules. This prevents future losses. It does not replay previously skipped history, which could also include deliberate deletions.

- All 429 focused checks passed with synthetic data and local HTTP streams on Node 26.15.1.
- A separate 10-case timing probe with one game, both sync orders and starts 0, 500, 999, 1,000 and 60,000 ms apart went from four passing to all ten. The sets overlap.

```sh
node --test test/homeassistant*.test.js test/two-devices-same-time.test.js test/several-accounts.test.js test/account*.test.js test/activitywatch*.test.js test/romm*.test.js test/tracker*.test.js test/presence*.test.js test/timer.test.js test/reporting.test.js
```
