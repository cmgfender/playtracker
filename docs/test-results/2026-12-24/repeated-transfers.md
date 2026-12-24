# Repeated library transfers

24 December 2026 · Combined changes in [#505](https://github.com/cmgfender/playtracker/pull/505) at `801d8211`, including [sessions kept out of charts](https://github.com/cmgfender/playtracker/pull/443) and [equal plays](https://github.com/cmgfender/playtracker/pull/502).

## Findings and fixes

| What happened before the fix | What changed |
| --- | --- |
| Two hour-long plays on different days became three hours after one was kept out of charts, the library moved and an older file was read. Both plays appeared in charts again. | Match against both charted and deliberately uncharted sessions. Keep the local chart choice. Carry the original identifier when an edited session stays out of charts. |
| Two plays shared a start and duration. After deleting one, an old file returned its hour as undated history. After shortening one to 15 minutes the total went back from 75 to 120. | Reserve one match per sitting and account for the remaining edited minutes separately. Undo and Redo restore those decisions. |
| A partial library received a second identical play. The total could look right while a note or a whole chart entry disappeared. A shortened second play could also be mistaken for an edit to the first. | Match the entire list before deciding which edits are stale. Notes break ties between equal sessions, even if the file lists them in reverse order. |
| A newly received play kept out of charts lost its note on an existing copy. | Restore that session using only the additional history minutes in the file. Previously assigned time stays where it was. |

## Verification

Run `node --test test/session-replay.test.js`. With the same test file on the original combined changes, 58 of 86 passed and 28 failed. With the fix, all 86 passed. The 38 added cases use server and on-device modes. They compare the lifetime total, tracked total, individual dates, notes, durations and chart membership after preview, confirmation and another import.

Additional local checks used synthetic libraries. All 32 transfers between the bundled phone engine and server passed across both directions and restarts. All 80 variations of edit, deletion, new play and older history passed. Six larger repeated imports with identical and distinct notes preserved every play, up to 5,000 equal sittings.

## Limits

This covers Vestigo JSON imports into manual and file-based copies. Linked accounts retain their own overlap rules. A file contains no deletion log. A deletion made on one device cannot tell a different, empty library to reject an older file. This change does not rewrite previously imported history or guess which past records to remove.
