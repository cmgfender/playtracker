# Achievement details and progress

December 30, 2026 · Server 1.3.1 review · Based on d5ee72bc0

Three games had descriptions that earned the fishing trophy. The title, minutes and unlocks survived a JSON transfer but the trophy did not. The export omitted the descriptions. It also lost hidden flags, group membership and partial progress.

Vestigo JSON now includes those details. An imported copy can advance an existing count only for the same entry, achievement and target. A replay cannot overwrite a platform reading or reopen an earned achievement. Invalid counts are ignored and the text `false` no longer grants an unlock. Linked entries still use the platform. CSV columns are unchanged. An old file that lacks those details cannot reconstruct them.

When a provider removed a locked goal or replaced an imported ID, its old counter could survive. Refreshes now clear counters that no longer have a matching locked goal. Tests cover partial pages, other games, a new provider ID, repeated imports and newer local counts.

Six of the first nine regressions failed on the original revision. A separate check caught false unlocks from text. During review the invalid-count case caught coercion of booleans, arrays and fractions. The existing exact export assertion now checks the additional fields and their restored values.

All 1,320 checks passed on Node 26.15.1, including 12 new cases. No failures, cancellations or skips. The run covered imports, exports, provider reads, replays, GameTrack, secret trophies and library invalidation. Lint and type checks passed. These tests used isolated libraries and in-process HTTP streams with provider fixtures. No live library or provider was contacted.
