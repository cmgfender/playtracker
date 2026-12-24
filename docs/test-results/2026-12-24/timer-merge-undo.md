# Stopping a play timer after Undo

24 December 2026 · Reviewed on the combined branch in [#505](https://github.com/cmgfender/playtracker/pull/505) at `801d8211`.

## Reproduction and correction

Start timing Tetris (Game Boy), merge it into Tetris, undo the merge and stop. Before the fix, a ten-minute session went to Tetris even though the Game Boy entry had been restored. The same thing happened with merges made in Librarian.

The journal now remembers when the same timer moves between games. Undo and Redo check the timer and game identities, including a new number assigned to a restored game. They change only the game for the current timer. Time and pauses are left alone. A finished or discarded timer stays gone and a later timer stays on its own game. The journal stores no copy of the running clock.

## Verification

Run `node --test test/timer.test.js`. The same 33 cases had nine failures before this change and all passed afterward. The new checks cover direct and Librarian merges, preview, Undo, Redo, the original game number being taken, a new timer, Stop and Discard.

The restart case paused a timer after 20 minutes, reopened the library 45 minutes later, undid the merge and resumed for another five minutes. Exactly 25 minutes were saved to the original game. Separate checks covered chained merges, multiple source games, an unrelated merge and a timer that started on the surviving game.

This works for changes recorded with the new code. An older merge did not retain the timer's former assignment. Existing sessions are left intact.
