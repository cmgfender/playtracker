# Library search and rating history · 1.3.3 review

Checked against 97de4df with disposable SQLite libraries on Node 26.15.1. No production writes.

| Reproduced problem | Change and regression check |
| --- | --- |
| A hidden exact spelling suppressed a visible correction. Copies outside Favorites could consume all 24 suggestions. | Select eligible games before spelling fallback. Test hidden, visible, all, favorite, played and a second page. |
| Typing goldensun put Golden Sun behind 62 longer titles. | Rank a whole compact title before partial titles for match sorting. Keep the explicit playtime sort intact. |
| Add play could put a game first from an excluded copy. | Use Library's recent order for the compact list. Check optional limits, manual activity and exclusion. |
| Undo kept the newer score but deleted its rating date on a shared clock tick. A later return to the same score could lose the score but keep the date. | Compare the score and its recorded date before any changes. Undo and Redo still work on other games in the batch. Use a fixed clock for both failures. |

All six new cases failed on the base revision. The combined local run passed 969 tests, with no skips. It included account and household changes, sync and outage recovery, Xbox history, transfers, Library, search, corrections, Undo, play logging, glance and showcase. HTTP tests used in-memory connections with the real request handlers.

The direct API benchmark exercised 63 routes or parameter combinations on 1,697 games with 81,452 achievements and 5,000 games with 237,931 achievements. All four reads per case returned 200. The smaller set also passed with JIT disabled. Approximate JSON size for recent games at 5,000 titles was 1,890 KB against 222 KB for titles and IDs. These are local observations, not network or device timings.

## Follow-up

A sweep of 208 edit sequences found seven more cases. Two different scores given on one clock tick used to leave no change in the date table. After changing the score again on another day and coming back to it, Undo could restore the original score while leaving the new date. The journal now retains the paired timestamp when the score changes. For older journal rows that lack the timestamp, a rating recorded after the edit is protected.

The same 208 sequences passed after the change. Both new regressions, including one with an older saved change, preserve a second batch member's Undo and Redo. All 13 bulk tests passed.

The first browser run also caught three New Year's assumptions. Before the first play, Insights compares the last two completed years. The current year has no share card or dated game cards yet. Verify the two years and partial-year label against the played years. Exercise sharing and phone widths on a populated review. Checked demo data at six points from December 31 through February 2, including both sides of the first January sync. Browser checks run in the PR.
