# Console copies and Time Machine

## Feature release tracking

Vestigo Server 1.0.15 · December 21, 2026 · Node 26.15.1 · no schema change.

## Reproductions and corrections

- A PS2 copy and a PS4 copy of God of War each had 235 minutes. Merging the two put all 470 minutes on PS2 and removed the PS4 label. Only plain manual logs now consolidate. Entries carrying a console, catalog, release choice or history retain their sessions. Re-adding PS4 looks up its own copy. An unspecified session against multiple manual copies goes to a neutral log.
- With the PS4 copy created first, the server rejected play from 2007 even after adding the PS2 copy. New sessions without a chosen copy now use the earliest supported group launch. Pre-launch dates still fail when all copies have known releases. An edit of one specific copy keeps that copy's date check.
- Merging plain March 1 and March 14 logs kept the earlier timestamp. The merged entry now keeps the latest play and sync times.
- A damaged release timestamp made the entire Apple TV showcase return HTTP 500. A 2023 reissue match made the N64 release of GoldenEye look like it launched on the first session in 2001. Time Machine now consults the first played copy, checks for conflicting first-day copies and validates the calendar and timestamps before applying the 600-game limit. The old early-access test expected a fabricated date. Its replacement verifies the chart omits the uncertain date and all 180 minutes remain in history.
- Hidden games, impossible days and play after the reporting date stay out of the spiral. The date and platform calculations use the same cutoff. The chart can have fewer than 12 qualifying games and wait for more data.

## Verification

66 focused tests passed without skips in disposable libraries using local HTTP handlers and in-memory connections. The 51 copy and library checks included preview, merge, undo, redo, re-adding, unassigned play, replacement accounts and session dates. The 15 showcase tests included an oversized date, a bad leap day, date rollover, Melee, same-name console editions, conflicting first-day copies and 1,201 games with the 600 highest-ranked dates damaged. The next 600 eligible games filled the chart.

Changed-file lint, server type checks, version checks and Unraid XML parsing passed. The TV checks exercised the server response. No Apple binaries are part of this server patch.

## Upgrade

Update the existing container using its usual image and data directory. The patch protects future changes. It cannot recover a label discarded by an old merge. Keep earlier backups if a library needs review.
