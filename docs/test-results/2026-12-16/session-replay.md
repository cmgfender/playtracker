# Keeping personal session corrections on transfer

16 December 2026 • Follow-up to #214

## Reproduction

Log 30 minutes on a plain game, a specific console or a remembered win. Export JSON, correct to 15 minutes and import the original file again. All three gave 45 minutes before the fix. Deleting the session before import also brought back the 30 minutes. The corrected engine keeps 15 minutes after editing and zero after deleting. A separate 12-minute session from the other library is still added once.

A second test combined 30-, 45- and 15-minute versions of the same session with another 20 minutes. An early fix credited the 15 minutes again as history, giving 50. The final adjustment waits for every session in the row and counts 35 in either order.

## Behavior and limits

The local correction journal and backups include the per-entry record of changed session identities. JSON carries an opaque origin for an edited session. It does not include a list of deletions or old notes. Import compares versions inside the matched entry, leaves local edits and deletions alone and explains the decision. A deletion does not delete someone's session on another device. Synced platform totals retain their existing rules.

This is prospective. It cannot reconstruct edits already made without this record, or identify individual sessions in summary-only CSV files. It does not automatically delete any earlier duplicates.

## Verification

Node 26.15.0 ran all 152 cases in test/session-replay.test.js, test/transfer-replay.test.js and test/transfer-consoles.test.js with zero failures or skips. The 48 new cases exercise the server and iOS runtime settings through the real application router, with in-memory libraries and synthetic sessions. They check old and current files, returning transfers, adjacent play, changing time, removing a session from charts, deletion, undo and redo.
