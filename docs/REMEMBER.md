# Remember old games

Librarian still starts with its library checks. **Remember old games** opens an optional shelf of 26 Nintendo 64 and 24 GameCube titles. It runs without an IGDB account and works with the local engine. This is a curated starting set. It does not claim to be the full catalog or a sales ranking.

Choose a console, browse by release year, then choose **Played** or **Beat it**. A short cue on each card can help you recognize the game. Dates use the original North American release year. **Around launch** keeps only the year. You can also pick a later year or leave it unknown. For an earlier import release or a game outside this selection, use the existing manual history tools.

Duration ranges are approximate main-story guides. A blank personal duration adds no minutes. Open-ended and multiplayer games often have no useful story length. Skip lasts until this sheet closes. **Review** shows all picks across both consoles before anything changes. Saving uses the existing playthrough journal, with one Undo for the batch.

## Optional RetroAchievements clues

Choose a [User Completion Progress](https://api-docs.retroachievements.org/v1/get-user-completion-progress) JSON response, or its Results array, to highlight matching titles for these two consoles. The reader processes one file locally. A match is a prompt to review the title. It does not assign a date, duration or completion to a play. No account connection, automatic sync, API key or remote request is involved.

## Data and tests

Selection was informed by [Nintendo 64 releases](https://en.wikipedia.org/wiki/List_of_Nintendo_64_games), [GameCube releases](https://en.wikipedia.org/wiki/List_of_GameCube_games), [Nintendo 64 best sellers](https://en.wikipedia.org/wiki/List_of_best-selling_Nintendo_64_video_games) and [GameCube best sellers](https://en.wikipedia.org/wiki/List_of_best-selling_GameCube_video_games). The optional rounded ranges use completion references for [GameCube](https://norva.pro/platform/nintendo-gamecube.html), [Super Mario 64](https://norva.pro/game/how-long-to-beat-super-mario-64.html), [Ocarina of Time](https://norva.pro/game/how-long-to-beat-the-legend-of-zelda-ocarina-of-time.html), [Pokémon Snap](https://norva.pro/game/how-long-to-beat-pok-mon-snap.html), [Star Fox 64](https://norva.pro/game/how-long-to-beat-star-fox-64.html) and [Donkey Kong 64](https://norva.pro/game/how-long-to-beat-donkey-kong-64.html).

- Found that opening a game first makes it hard to remember titles you never tracked. Added an offline shelf that filters names and aliases across entries, games and matched metadata.
- A stale selection can double-count a play after a sync. The save now checks the shelf again within the transaction and refuses the whole batch on conflict. The unrestricted bulk tool remains available separately.
- Three local tests passed on December 14, 2026. They covered a launch-year completion without hours, mixed consoles, preview and Undo, duplicates and concurrent changes, invalid years, and local RetroAchievements matching. The browser test exercises both server and embedded modes with synthetic records.

Run `node --test test/classics.test.js test/suite/ui-e2e-classics.test.js`. The browser cases use the project's Playwright setup.

## Regression log

- The first browser run exposed a collision between the dialog's Back and Cancel button and the app's history shortcut. A dialog-specific attribute keeps the user in Librarian. Back also restores the scroll position. Both browser tests now check for the same release filter, play year and hours before saving. RetroAchievements matches show their release year even outside the year groups.
- The design check caught a 650 weight in the new cards. They now use the existing 600 weight.
- Repeat sync on Node 23.9 rejected numbered SQLite parameters. Three statements now bind each positional value explicitly and keep their unchanged-row checks. The 36 Librarian and correction cases passed on Node 22 and 23.9.
