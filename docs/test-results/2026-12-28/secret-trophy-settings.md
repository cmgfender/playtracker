# Secret trophies and What to show

December 28, 2026 · Server · Based on #730 at `e78756cd7`

## What went wrong

The TV looked for a card ID on a face-down clue. The ID had already been removed, so turning off streaks left the total at 600. Earning two of those hidden cards then reduced the total to 598. The personal page also received themes that had been switched off. Turning off achievement rarity could leave the player percentage in a TV discovery.

## What changed

The server keeps the key for each clue privately while that clue is cached. It applies the same settings to discoveries and clues for both screens before the TV counts or chooses them. The key does not travel with the clue. Hiding part of the deck also hides awards about the whole collection, which can identify a hidden theme or game. No saved play or earned awards change. A secret card's difficulty remains visible when platform achievement percentages are turned off.

## Checks

- All six initial reproductions failed before the fix. They covered the shrinking total, four settings and a recorded achievement with a player percentage.
- A seventh case checks all 16 combinations of achievements, streaks, device information and achievement rarity. It compares the page and TV totals, recent discoveries, theme and difficulty counts, and all the riddles the TV can display. Turning the settings back on restores the previous collection.
- A first run directly on #725 reproduced its known missing dependency on session confidence. This branch includes the correction in #730.
- On this branch 716 checks passed on Node 26.15.1 with no skips or cancellations. Lint and type checks passed. A separate temporary combination with the other trophy, Household and stats changes passed 1,212 checks. The runs overlap.
- Tests used temporary databases and in-process HTTP streams. The new phone browser case is included. Chromium execution on this exact revision is still pending.
