# Remember old games

Library › Tidy up brings together **Check hours**, **Remember old games**, **Date old games**, **Duplicates** and **Recent fixes**. The original queue, manual corrections, restore points and undo history remain available. Bookmarks to the original pages still work.

Remember old games has 656 built-in choices across 88 systems. The starter list includes the original 26 Nintendo 64 and 24 GameCube titles plus around thirty each for NES, SNES, Genesis and Atari 2600, and a few for every other console and home computer, from the Magnavox Odyssey to the Switch 2. It works without an account and with the local engine. This selection is a starting point, with no claim to completeness or sales rank.

For a shared name, Remember checks the existing series catalog and its hardware years. A confirmed release can be listed separately from a later remake or reboot. A known copy on a different system also stays available. Check the system badge, then choose Played or Beat it to add an independent copy. Same-system duplicates are checked again on save. An uncertain title stays off the shelf when it might already be in your library. Locked games and different matched IGDB identities are excluded from merge suggestions.

With **Settings → Game details** connected, the existing [IGDB client](https://api-docs.igdb.com/) also looks up popular releases, covers and typical main-story time. System and year filters and text searches are sent to IGDB. Library exclusions are computed in Vestigo. Choose Show more to browse another page. A failed lookup offers Retry and leaves built-in picks usable. The selected platform must have a listed release. We prefer North America, then worldwide, then the earliest eligible region. Provider times are optional. The server keeps recent results briefly in memory to validate a selection during preview and save. A restart or expired selection can require another lookup.

Choose a console, browse by release year, then choose **Played** or **Beat it**. A short cue on each card can help you recognize the game. The built-in dates use the North American release year. **Release year** keeps the year you remember. When the system has a known launch day, the chart spreads hours only from that day through year end or today. When the day is unknown your hours count toward lifetime totals and stay off the daily chart. The year stays attached to your memory. Checkup offers a preview and Undo for eligible full-year estimates made before this change. You can also pick a later year or leave it unknown. For an earlier import release or a game outside this selection, use the existing manual history tools.

The offline day references cover [Melee](https://www.mariowiki.com/SSBM), [GoldenEye 007](https://www.nintendolife.com/games/n64/goldeneye_007), [Super Mario 64](https://www.nintendolife.com/games/n64/super_mario_64), [God of War for PS2](https://blog.playstation.com/2025/03/14/celebrate-god-of-wars-20th-anniversary-with-god-of-war-ragnarok-dark-odyssey-collection/) and [God of War for PS4](https://blog.playstation.com/2018/04/12/the-countdown-to-god-of-war-begins-today/). Other dates depend on [IGDB release information](https://api-docs.igdb.com/#release-date). Month and year precision cannot establish a launch day.

**Year played** only describes when you played. If you remember finishing then too, check **I beat it in 1996** (or the year you chose). You can confirm a 100% or stop year the same way. Changing the year or the result clears that check. Leaving it unchecked still saves your progress. You can add the finish date later on the game page.

Switching tabs keeps the console, filters and unsaved choices in memory while the app stays open. Return to **Selected** to see choices across systems. Review the list again before saving. Reloading, signing out or replacing the library clears the draft. If you were matching a RetroAchievements file, choose it again when you return.

Duration ranges are approximate main-story guides. A blank personal duration adds no minutes. Open-ended and multiplayer games often have no useful story length. Skip lasts until you leave this page. **Review** shows all picks across systems before anything changes. Saving uses the existing playthrough journal, with one Undo for the batch.

## Optional RetroAchievements clues

Choose a [User Completion Progress](https://api-docs.retroachievements.org/v1/get-user-completion-progress) JSON response, or its Results array, to highlight matching titles on the same system. The reader processes one file locally. A match is a prompt to review the title. It does not assign a date, duration or completion to a play. No account connection, automatic sync, API key or remote request is involved.

## Data and tests

Further references include [PS1 releases](https://en.wikipedia.org/wiki/List_of_best-selling_PlayStation_video_games), [PS2 releases](https://en.wikipedia.org/wiki/List_of_best-selling_PlayStation_2_video_games) and [PS3 releases](https://en.wikipedia.org/wiki/List_of_best-selling_PlayStation_3_video_games).

Selection was informed by [Nintendo 64 releases](https://en.wikipedia.org/wiki/List_of_Nintendo_64_games), [GameCube releases](https://en.wikipedia.org/wiki/List_of_GameCube_games), [Nintendo 64 best sellers](https://en.wikipedia.org/wiki/List_of_best-selling_Nintendo_64_video_games) and [GameCube best sellers](https://en.wikipedia.org/wiki/List_of_best-selling_GameCube_video_games). The optional rounded ranges use completion references for [GameCube](https://norva.pro/platform/nintendo-gamecube.html), [Super Mario 64](https://norva.pro/game/how-long-to-beat-super-mario-64.html), [Ocarina of Time](https://norva.pro/game/how-long-to-beat-the-legend-of-zelda-ocarina-of-time.html), [Pokémon Snap](https://norva.pro/game/how-long-to-beat-pok-mon-snap.html), [Star Fox 64](https://norva.pro/game/how-long-to-beat-star-fox-64.html) and [Donkey Kong 64](https://norva.pro/game/how-long-to-beat-donkey-kong-64.html).

- Found that opening a game first makes it hard to remember titles you never tracked. Added an offline shelf that filters names and aliases across entries, games and matched metadata.
- A stale selection can double-count a play after a sync. The save now checks the shelf again within the transaction and refuses the whole batch on conflict. The unrestricted bulk tool remains available separately.
- Three local tests passed on December 14, 2026. They covered a launch-year completion without hours, mixed consoles, preview and Undo, duplicates and concurrent changes, invalid years, and local RetroAchievements matching. The browser test exercises both server and embedded modes with synthetic records.

Run `node --test test/classics.test.js test/librarian-discovery.test.js test/suite/ui-e2e-classics.test.js`. The browser cases use the project's Playwright setup.

## Regression log

- The first browser run exposed a collision between the dialog's Back and Cancel button and the app's history shortcut. A dialog-specific attribute keeps the user in Librarian. Back also restores the scroll position. Both browser tests now check for the same release filter, play year and hours before saving. RetroAchievements matches show their release year even outside the year groups.
- The design check caught a 650 weight in the new cards. They now use the existing 600 weight.
- Repeat sync on Node 23.9 rejected numbered SQLite parameters. Three statements now bind each positional value explicitly and keep their unchanged-row checks. The 36 Librarian and correction cases passed on Node 22 and 23.9.

The Xbox 360 copy of The Elder Scrolls IV: Oblivion uses the [original North American shipment on March 20, 2006](https://www.gamespot.com/articles/oblivion-ships-to-stores/1100-6146210/). The later digital listing and remaster dates belong to other releases.
