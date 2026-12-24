# Sessions across pages and navigation

December 24, 2026 · release/1.1.1 at 801d821 · synthetic libraries

## A selected play could turn into another game's play

Selected a Lighthouse session among 160 plays, removed it on a second client and logged an earlier Harbour play that reused its number. Scrolling fetched Harbour on page two. The screen showed 161 rows and two checks for one selection. Confirming Delete removed Harbour. Moving the original play to an older date also allowed an outdated selection to change its chart visibility.

The list now keeps one row per number. A repeated number triggers a fresh first page with a message to select again. The old selection and range anchor are cleared before loading. An ordinary page boundary preserves selections.

## Leaving before a save finished hid Undo

Moving to Library while a bulk change was pending produced an error about classList after the save succeeded. A late response now leaves the old page alone and still offers Undo.

## Verification

- Both failures reproduced in desktop and phone layouts before the fixes.
- All 8 new browser cases passed independently on the release branch. The checks cover the database, unique rows, selection counts, Shift selection, legitimate edits across pages, late replies and Undo.
- 55 browser checks passed together with the pending selection, late-reply and session version changes. No skips.
- Local Chromium used the server and iPhone runtime with synthetic requests routed in memory. This does not cover a native device or production data.
