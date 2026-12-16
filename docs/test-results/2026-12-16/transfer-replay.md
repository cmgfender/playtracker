# Replaying an export after a correction

16 December 2026 • Draft follow-up to #213

## Reproduced through the embedded engine

* Remember Super Smash Bros. Melee on GameCube for its December launch with 600 minutes, export it and import into a fresh second library.
* Correct to 420 minutes, close the database, reopen and import the original export.
* Before this change the importer created one extra entry and showed 1,020 minutes. After the fix it creates zero and shows 420. The release year stays 2001.
* A backup preview followed by a note edit correctly returned HTTP 409 on confirmation and preserved the edit.

## Fix and scope

A new playthrough has a random, persistent play ID in both export formats. The ID is scoped to its platform. A conflicting title, time or window keeps the destination record and appears in the import summary. Other rows still import. For older files with a tracking instant, a fingerprint remembers the received version. An older local correction without an ID needs matching tracking instant, original minutes and window. A file lacking identifying evidence cannot reliably distinguish a different play from an edit. This does not automatically delete suspected duplicates in older libraries.

## Local checks

Node 26.15.0 passed all 104 tests in test/transfer-replay.test.js and test/transfer-consoles.test.js with no skips. The 48 added regressions cover zero, larger and smaller corrections, known and unknown play years, JSON, CSV, pre-ID imports, repeated rows, two simultaneous plays, reversal and return transfer, rename, console isolation, invalid IDs and editing a pre-ID library. Synthetic data only. Full server CI and device verification are separate.

## Follow-up through both routers

A Metroid Prime play with an unknown date and a later year-only correction could have the same empty chart window on both sides. Preview missed that disagreement in both directions. Compare the saved year, keep-playing answer and chart choice independently. Six additional JSON and CSV checks cover these differences. All 75 embedded switch tests passed, including 32 edit and return paths and eight stale restore paths with actual recovery from the safety copy.
