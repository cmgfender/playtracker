# Finding older Xbox games and recovering missing playtime

December 21, 2026 · Based on 1.0.11 · Synthetic Xbox accounts

## Corrected hours

A library with 600 Xbox minutes was corrected to 720. On 1.0.11, four unchanged syncs then showed 840, 960, 1,080 and 1,200 minutes. A downward correction could look like repeated drops in the Xbox counter. Undo could leave excess minutes behind. An empty reply received after an edit could also reuse the older total.

Xbox now marks values taken from local storage. While saving, the sync uses the latest stored row for these values. Only fresh readings can receive the signed correction or count as a change to the Xbox counter. In the same example the total stays at 720 across all four syncs. Thirty new minutes bring it to 750, with the original Xbox reading of 630 in the snapshot. An outage followed by the return of real readings also retains the correction.

When someone sets a total before Xbox ever supplies a counter, the first reading can cover that same play. Vestigo now keeps the chosen total and uses the first counter as the starting point for future increases. A manual 600 followed by a first reading of 600 stays at 600. With 30 minutes of new play it becomes 630. Undo interprets the earlier edit against that first reading and keeps subsequent sessions. A game with an earlier positive counter retains its existing signed correction across an outage.

This prevents new errors. The change does not subtract time from existing libraries. Real sessions and past corrections would need to be compared before changing any previously affected game.

## Older games and missed playtime

- When the most recent 1,000 titles were full, an app, dashboard, game without unlocks or previously recovered game in the first achievement list could prevent a check of the player's other list. An older Xbox 360 title with unlocks remained missing. The importer now checks the other list when the first adds no new eligible game, a player ID is available and there are requests left.
- The account could make another list request after a rate limit. An error inside a successful response could also be mistaken for an empty page. The importer now recognizes both forms and stops further list reads on a rate limit.
- An interrupted second list could wait a full day to resume. A temporary failure on either list now preserves progress for the next eligible sync after an hour. Ordinary scheduling and the account's remaining quota still apply. A successful read or a permanent refusal retains the daily interval.
- The two lists can repeat the same title. The fallback cannot replace the first accepted record with an older copy. Recovered games retain their unlock dates without inventing playtime.
- Weekly rechecks could skip a game forever if Vestigo had recorded some time from live activity and the player had never launched it again. In the reproduction, Vestigo held 48 minutes even after Xbox made a total of 600 available. Both grouped and single-game reads now check for a missing Xbox total independently of the locally tracked minutes. The 48 minutes stay in the original session and the remaining 552 go into history.
- After a clock correction, a check dated months ahead could block both older games and playtime checks. The importer now ignores cooldowns dated more than two hours ahead. A small clock difference still respects a recent check. Account limits and the daily and weekly intervals remain in effect.

## Verification

Twelve of thirteen older-game and missing-time cases failed on 1.0.11. All thirteen passed after the change, including a full 1,000-title page, a 999-title page, a limited budget, a missing player ID, a mid-list interruption and a 20-game weekly backlog that cleared in groups of 15 and 5. The thirteen also passed in a broader group of 230 Xbox and achievement tests with the server request handler running in process. These tests use simulated responses. They cannot establish what a particular live Xbox profile has played.

Eighteen of 22 correction cases failed on 1.0.11. All 22 passed with the change in the server and embedded iPhone runtimes. The cases cover increases, reductions, zero, unchanged syncs, new play, edits during an empty reply with and without a new launch, a returning counter, first readings below, equal to and above the chosen total, Undo and Redo. All 287 Xbox, achievement and Librarian checks passed together with the request handler running in process. A separate 771 tests for Librarian, sessions and transfers also passed.

Run the three focused files with `node --test test/xbox-older-games.test.js test/suite/xbox-sync.test.js test/suite/xbox-corrections.test.js`.
