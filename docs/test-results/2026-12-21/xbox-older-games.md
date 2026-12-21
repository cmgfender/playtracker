# Finding older Xbox games after the recent list fills up

December 21, 2026 · Based on 1.0.11 · Synthetic Xbox accounts

## Findings

- When the most recent 1,000 titles were full, an app, dashboard, game without unlocks or previously recovered game in the first achievement list could prevent a check of the player's other list. An older Xbox 360 title with unlocks remained missing. The importer now checks the other list when the first adds no new eligible game, a player ID is available and there are requests left.
- The account could make another list request after a rate limit. An error inside a successful response could also be mistaken for an empty page. The importer now recognizes both forms and stops further list reads on a rate limit.
- An interrupted second list could wait a full day to resume. A temporary failure on either list now preserves progress for the next eligible sync after an hour. Ordinary scheduling and the account's remaining quota still apply. A successful read or a permanent refusal retains the daily interval.
- The two lists can repeat the same title. The fallback cannot replace the first accepted record with an older copy. Recovered games retain their unlock dates without inventing playtime.

## Verification

Eight of nine targeted cases failed on 1.0.11. All nine passed after the change, including a full 1,000-title page, a 999-title page, a limited budget, a missing player ID and a mid-list interruption. The nine also passed in a broader group of 226 Xbox and achievement tests with the server request handler running in process. These tests use simulated responses. They cannot establish what a particular live Xbox profile has played.

Run the focused cases with `node --test test/xbox-older-games.test.js`.
