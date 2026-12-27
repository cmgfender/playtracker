# Game pages and the Unraid template in 1.2.51

## Findings

- The second run of #587 took 5,511 ms against a 5,000 ms game detail limit. The changed matching function is only used by capture listings. A local profile of the same game request showed the franchise index asking for every copy's first and last days, followed by career rankings grouping the same play by game and year. The 5,511 ms duration itself did not reproduce locally.
- The game page now asks for the story first, shares the yearly dates with the franchise index and looks up separate dates for games with multiple counted copies. A subset never replaces the full list used to check launch dates. The scale test reports the duration and keeps its existing limit.
- A synthetic game numbered 4294967297 shared its yearly rows with game 1 because the column stored 32-bit integers. Game 1 showed four days played instead of three. The monthly history had the same problem. Each affected integer column now expands when an ID needs more room. Combining historical and recent rows keeps the wider representation even if just one part needs it. The monthly sort also retains the full IDs. The test covers moving a copy between games, hiding and restoring it, and the same year spanning both history partitions.
- A raw ampersand in the 1.2.5 notes made the Unraid template fail XML parsing on line 38. Escaped the text and added a check over the whole template, including older notes.

## Checks on December 27

- 231 focused checks passed on Node 26.15.1, none skipped. The local tests used the server handler in process for HTTP calls. Full HTTP and Chromium coverage runs separately in CI.
- Used synthetic data with 20,000 copies and 200,000 sessions. Before and after the change, the game returned 959 minutes and ten sessions. With 1,000 pairs and then 10,000 pairs of copies, the chosen game returned 1,787 minutes and twenty sessions. Complete game detail responses matched byte for byte for each comparison. These are correctness comparisons, not estimates of response times on other machines.
- Both Unraid templates and the Community Applications profile parsed as XML. No database migration, automatic reassignment of captures or changes to stored playtime.

See also [capture matching](capture-neighbors.md) and [Restore Points](restore-points.md).
