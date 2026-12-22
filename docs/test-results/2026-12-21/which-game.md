# Which game did I play?

Local Vestigo verification · December 21, 2026

## What a first-time player could get wrong

| What happened in the test library | Change and check |
| --- | --- |
| Typing Echo Point in Library buried the exact title behind nine sequels. Add a game showed four sequels and left out the original. Even the short search text was clipped at phone width. | Title searches start with Best match and keep a sort the player deliberately chooses. The compact Sort control frees up space for the search text. The original appeared first on both screens. |
| Adding Echo Point again with just its name cleared Beaten and added an empty second copy. Notes, favorite, rating and minutes survived the original bug. | The save handler checks the library even while suggestions are loading. The repeat opened the original with one copy, Beaten, 7h 31m, a favorite, rating 8 and its note. The saved rows and Undo history were unchanged. The older title-only form has a server guard too. |
| A draft with a different status or hours could be applied to an existing title by mistake. | Review shows the matching games and their details. A separate game takes an explicit choice. Escape and Return to my draft preserve the fields. A hidden match remains hidden. The saved separate game had 2h and Playing while the original retained 7h 31m and Beaten. |
| Matching PC titles both said 12h 34m. The player could easily pick the wrong one. | Search, Add play, Librarian and the correction sheet distinguish the 1998 and 2018 releases. Year hints use saved evidence before explicitly selected IGDB metadata. Account labels respect the selected source. A guessed match cannot silently rule out an existing title. |
| With two known editions, choosing a third different IGDB ID required a system even though the player had already identified the game. | An explicitly different match can be kept separately. With the simulated catalog delayed, local results still appeared. The 2024 record saved with its own ID and the earlier two kept their IDs and minutes. |
| After combining two editions, both edit sections still read PC · 12h 34m. | Each control names its saved release. Identical labels without a year get stable copy numbers. Increasing the 2018 copy to 13h 34m left the 1998 copy at 12h 34m. Undo restored both. Copy numbers also survived a change in sort order. |
| A mistyped merge target offered unrelated recent games. A failed search gave no way to tell what happened. | New input clears the prior selection and disables confirmation. An empty result offers search guidance. A failed request offers Try again. Retry does not select a game. |
| The original was compared with a remaster’s four-hour estimate. The game page claimed 3.1× typical playtime. An initial fix still left a misleading Finish forecast below Notes. | The page identifies the IGDB listing. Conflicting release evidence keeps the comparison out of the summary and forecast, including a saved original with an unknown year. The server checks counted copies before using a catalog duration in forecasts, pace, backlog, completion recommendations, length findings and Checkup. Excluding the conflicting original restored the remake’s valid forecast. No playtime was rewritten. |

## What testing caught during this pass

- The first Undo assertion compared a whole response, including library-wide rank and share. Correcting another game changes these computed numbers. The check now compares stored game, copy, session and metadata rows and verifies the selected game's minutes separately.
- Four GoldenEye checks caught a lost zero-minute label. An untouched Xbox copy now reads “0m recorded” and a known play with unknown hours keeps its own label. Adding 1h 30m to the Nintendo 64 copy kept Xbox at zero.
- One draft review rendered an empty text read while a list optimization deferred its item. Review choices now render immediately. Computed visibility, keyboard dismissal and reopening the draft are covered.
- Test fixtures and providers were synthetic. No live library was inspected for historical damage. Existing duplicates or lost statuses require separate evidence before any repair.

## Verification

| Selected checks | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Server and shared logic | 1,647 | 0 | 0 |
| Browser journeys | 357 | 0 | 0 |
| Bundled phone engine | 606 | 0 | 0 |
| Total | 2,610 | 0 | 0 |

The browser total includes 205 Librarian, search and IGDB cases, 104 full-library and phone-save cases, 24 new release scenarios, 15 focused existing flows and 9 recommendations checks. The 24 new API checks are included in the server total. Lint and type checks passed. The screen review loaded all 14 images and seven links at four widths from 320 to 1,280 pixels.

During the engine run, macOS offloaded the bundle and source to iCloud. Steam daily reports 96 through 149 failed to start the engine. After restoring the files, the full 149-case Steam suite ran from a local temporary directory with the same bundle checksum. The interrupted run is retained separately. The repeated cases count once. A fresh engine build reproduced the checksum and all nine changed web files matched the packaged copies.

The browser suites ran in stages. The broader Library and Librarian groups passed after the copy and zero-minute fixes. The last forecast change was rechecked with the edition and IGDB suites and the focused user flows. Repeated runs, screenshot captures and the gallery checks are excluded from the counts. The performance fixture exercised 600 games and 30,000 sessions. Seven performance tests passed.

New regression coverage lives in `test/editions.test.js` and `test/suite/ui-e2e-editions.test.js`. The paired titles come from `test/suite/helpers/editions.js`. The local results directory contains the test logs, before and after screenshots, and a self-contained screen review. The complete patch starts at the source tree for server 1.0.14 (50e2f28). The smaller patch starts at the previous first-day review tree.

This was a local Node 23.9.0 and Chromium run with isolated libraries and in-process HTTP fixtures. The Node 26 binary was an unavailable cloud placeholder. The iPhone checks exercised the packaged JavaScript engine and simulated the app bridge in Chromium. Native iOS, a physical phone, the Docker runtime, production sync and independent usability testing remain unverified by this pass. No deployment, PR or TestFlight change.
