# Title matching memory · 1.3.3 review

The duplicate finder stored each pair of UTF-16 units as a 64-bit number. Its two lookup tables could retain 200,001 entries each, plus the normalized title table. Keep exact unsigned 32-bit pairs, skip caching inputs longer than 256 units and put smaller limits on constrained servers. The existing idle collection now drops unusually large lookup tables. No timer or additional collection was added.

## Checks

310 focused tests passed locally on Node 26.15.1. Tests cover title keys, title collisions, series, sequels, suggestions, sync, duplicates, merges, backup and memory release. The two new tests also passed with 64 MiB old space. One checks 1,000 combinations of code units and characters against a string-based reference. Another exercises bulk lookups and idle collection. Title normalization and stored title keys are unchanged.

For 75,000 unique synthetic names, call normalizeTitle, numbers and similarity in order, twice, then exercise the idle collector with its growth condition met. Compare the change in used heap plus array buffers after collection. With a normal heap, the first pass retained 47.60 MiB, down from 58.71 MiB, and 0.19 MiB remained after idle cleanup. The original two passes took 248 and 20 ms, the revised ones 267 and 23 ms. The score totals agreed exactly. After idle cleanup the next bulk comparison has to rebuild the tables.

With a 64 MiB old-space limit the first pass retained 1.04 MiB. The second took 237 ms because the full set does not fit the smaller caches. Normal libraries stay warm. These are incremental measurements of title matching, not the resident memory of an entire server.
