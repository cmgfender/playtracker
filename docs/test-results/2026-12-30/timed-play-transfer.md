# Session timing after a library transfer

December 30, 2026 · Server 1.3.1 review · Based on d5ee72bc0

A game played at 1:13 pm on Friday the 13th earned its timed trophy. After a JSON export and import the same twenty minutes were present but the trophy disappeared. The file did not say whether the clock time had been measured. Pinned sessions and play known only within a window also lost their precision.

New exports carry the session precision. The importer restores it only from Vestigo files. An estimated end, a sync gap, a date alone or an older file cannot turn a guess into an exact clock time. A replay leaves local corrections alone. Sessions outside the charts stay outside them.

Three original reproductions failed. All 12 focused cases passed in a wider run of 1,150 checks, with no failures, cancellations or skips. That run included imports, exports, replay, secret trophies, milestones and cache dependencies. It used temporary libraries on Node 26.15.1 with in-process HTTP streams. Lint and type checks passed. No live accounts or external services were used.
