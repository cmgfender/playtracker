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
