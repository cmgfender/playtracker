# Overnight PlayStation reports and streaks

December 16, 2026 · generated accounts and reports · Node 26

## Two visits were enough to halve a streak

The totals check passed for PlayStation seed 2138, with no live presence. It recorded all 8,941 minutes and all 39 days, but the longest streak was 12 days. The generated play ran for 24 consecutive days. Two separate decisions dropped a day each.

- The counter for one 680-minute launch arrived after a cached read. Its reported finish was 4:25 a.m. A six-hour limit on guesses had left the session without times, and only its larger day counted toward the streak. The engine now uses a single launch with a recent finish to place 415 minutes before midnight and 265 after. It checks the earlier game activity, first play, conflicting observations, length of absence and the 12-hour provider limit before using the new path. This change alone recovered a 16-day run.
- A different report for two launches included a 125-minute estimate between 11:08 p.m. and 1:23 a.m. Neither date could hold the entire visit. A streak previously counted just the date with the larger share. Both dates now count when the available time requires at least one minute on each. When one date could still account for the visit, the original single-day rule applies. The Activity explanation describes this rule. No session clock is manufactured to change a streak.

## Tests

Before the fixes, three placement cases and two streak cases failed. All 17 new focused cases passed after the fixes. They include cached and daily checks, the twelve-hour boundary, incompatible prior or first play, a second game, multiple launches, absent counts, a week away, invalid windows, second-level precision and filters by game and platform. Seed 2138 now reports a 24-day run ending March 28. This case is checked in CI, including the streak, the number of days played and the total.

The new inference applies to incoming reports. Streaks use the window evidence available in the library without rewriting its sessions. Time within multi-launch reports remains estimated. There was no production data migration or TestFlight change.
