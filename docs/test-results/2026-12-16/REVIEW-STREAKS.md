# Review a streak and handle a temporary zero

December 16, 2026 · synthetic libraries

## What the deeper comparison found

A passing lifetime total does not prove each date. In Steam seed 2171, a valid check saw an 11:08 p.m. launch. The next report returned a temporary zero and a newer 2:13 a.m. launch. The counter then recovered with 254 additional minutes. The previous version had lost the first timestamp and assigned all 254 minutes to the second day. The longest streak was 24 days instead of 34.

A zero reading now retains the preceding Steam start while the counter is low. Recovery can reuse it in the existing two-launch calculation only when both visits fit, the later launch still matches, and no release date, earlier credit, other game or live observation conflicts. One and two consecutive zero readings both failed before this fix. Both now match the clean report with 52 minutes on the first date, 202 on the second, and the original 34-day streak. The exact length of each launch remains an estimate.

## What players can check

In Activity, open **How is my streak counted?** to see how the date rule and chart range interact. **Review your longest streak** opens Sessions on the matching dates and platform. This makes it possible to inspect estimated sessions behind the number. A synthetic three-day run spans December 31 through January 2. The range excludes December 29.

## Verification

Eight launch cases cover repeated zeroes, a clean reading, another game, observed overlap, a newer release, a short credit and a previously counted start. The date-range API fixture and the 185 placement, correction and simulation checks passed locally on Node 26. Browser tests for both phone layouts check the actual link, touch height, route, date boundaries and visible sessions. The 600 interrupted histories compare the earlier server #207 with the final revision across Steam, Xbox and PlayStation, with and without live activity. Estimates remain uncertain when reports omit visits. No changes to existing data on upgrade.
