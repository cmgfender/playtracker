# GameTrack playtime, ownership and unlock history

December 30, 2026 · Server 1.3.1 review · Based on d5ee72bc0

## What failed and what changed

- A ten-hour PlayStation title with two trophy sets imported as twenty hours. The sets now stay separate for trophies while hours and launch counts use the largest cumulative value per title. Distinct title IDs still add together. A row missing its ID can use a single known ID for the same game and set.
- Two same-name trophies on separate PlayStation sets could inherit each other's earn date or lose an earned trophy on a refresh. A numbered trophy keeps its identity. Matches by name for an unnumbered GameTrack trophy stay within its set. Malformed alternate ID lists are ignored.
- A repeated Nintendo record inflated hours. A later row with an older Steam reading could lower the imported total. Both now use the largest cumulative reading per title, independent of row order.
- Three trophy sets cast three votes when matching a two-player library, causing the wrong account to gain hours on three games. Repeated title readings now count once as evidence when identifying the player.
- A timestamp on a locked row could date a game's play. Real epoch timestamps were missed. Two linked editions could borrow each other's unlock dates. The same earned flag and time now govern both the achievement and its history evidence. Linked copies use their own dates. A diary entry without enough information to choose between two editions no longer dates both.

These changes prevent incorrect new imports. They do not rewrite previously imported playtime or infer missing historical ownership.

## Evidence

The original service files matched the 1.3.0 tag. Of 47 new cases, 37 failed before the fixes. All 47 passed in a run of 455 checks on Node 24.24.0. The combined review on Node 26.15.1 passed 1,723 checks. These totals overlap. Neither run had failures, skips or cancellations. Lint and type checks passed.

The combined run included the session timing and achievement detail changes plus snapshots of the settings, sign-in and Library sorting work. It used isolated databases, in-process HTTP streams and provider fixtures. It did not contact a live account or run a browser.

A separate mixed-library exercise kept 180 games, 480 trophies and 1,364,400 minutes after reversing the file, adding duplicate rows and restoring a JSON export. Each game's total matched its session minutes at every step.
