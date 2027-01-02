# First choices and rating estimates · January 2, 2027

## What changed

The picker could save a prediction made after a short trial as evidence of how well it predicted a first play. The test reproduced that with a 30-minute game. The picker can still show the estimate. It now checks for play, unlocks and ratings on the game and its other editions before keeping a new forecast. Existing saved records stay intact.

For Start something new, compare each genre and theme with the player's available unstarted games when each recorded start occurred. An item must have been seen in the library beforehand. Ignore uncertain histories, shared dates, repeated plays, imports and ambiguous editions. Require 12 distinct timed starts spanning a month, at least three matching starts in each half, a recent example and a surplus over supply in both halves. Use the current time of day only with enough examples.

A qualifying game can move one place among close matches. Protect saved choices, objections, time fit and rating estimates. Never introduce a game the picker ruled out. Searches, other modes and explicit stars stay as they were. This uses existing local records and adds no saved preference.

## Checks

- 90 standalone checks passed on Node 26. Another 181 checks passed with the phone and search changes from [#829](https://github.com/cmgfender/playtracker/pull/829), including restores, library history and cached results. These sets overlap. The rollback test initially retained a temporary result. Calculating the pattern without caching inside transactions fixed it.
- For a controlled comparison, a synthetic player previously started 12 puzzle games. The next puzzle title competed against 30 equally rated alternatives. The picker ran twice with the same 512 seeds. In the control the past sessions were imports, so their times were ineligible. Neither list saw an outcome for the next game.

| Where the puzzle title appeared | Control | With repeated choices |
| --- | ---: | ---: |
| First | 13 | 29 |
| First three | 51 | 70 |
| First ten | 164 | 171 |

These are seeded comparisons in one synthetic fixture. They do not establish that real players choose or enjoy more of the suggestions. No suggestion moved more than one place in that fixture. Matching games kept identical forecasts and fit scores. A separate fixture rejected even a small reduction in a known forecast. Additional cases covered a change of preference, missing history, future purchases, a uniform library and a stale pattern.

The pattern calculation alone took about 59 ms cold and averaged under 0.01 ms for 1,000 cached reads on a local fixture with 20,000 games and 200,000 sessions. These are measurements of one run. This is separate from the time to load the whole page.

## Follow-up with different histories

The first version could promote an evening pick based only on mornings. The revised rule needs evidence for the current time of day in both periods, and at least one match in the last three qualifying starts. All 90 isolated checks and 182 combined checks passed after the change.

The broader comparison used seven kinds of synthetic histories, 24 libraries each and 32 seeds per library. This gave 5,376 paired lists. Ratings and subsequent choices were held outside the picker. The change left all lists alone for stale histories, a change of pattern visible in the records, an evenly tagged catalog and a shift to a different time of day.

For stable histories, 266 of 768 first picks appeared among the following month's simulated starts, compared with 208 previously. An unannounced reversal with no sign in the available history went the other way, 396 compared with 449. These counts include repeated seeds on the same libraries. They measure coverage and cannot tell whether a player accepted a suggestion.

On the stable histories 174 of 744 distinct games had paired predictions and a later rating. Mean absolute error stayed at 0.49 stars in both orders. 54 came within 0.30 stars and 12 missed by at least one star. The change affects choice order only. Neither set of synthetic numbers predicts real-world accuracy.
