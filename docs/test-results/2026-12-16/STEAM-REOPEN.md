# Correcting a brief Steam reopen

December 16, 2026 · synthetic libraries · Node 26

## What happened

Steam seed 2176 had a 137-minute evening visit followed by an immediate launch and quit at 10:02 p.m. The next read included the second launch and the minutes from the first visit. That evidence is also consistent with playing until 12:19 a.m. Vestigo showed 19 minutes on an idle date. There was no observation of the first visit. A six-hour reporting window was too short to offer the date-only correction.

This case stood out in the comparison of #209 and #210. Among 300 interrupted histories without live play, incorrect longest streaks fell from 44 to 30. Sixteen streak lengths moved closer to the actual length and one moved farther away. In that case the overnight rule correctly restored March 24, but the false March 15 then linked two shorter runs. The estimate of an 11-day run changed from 12 to 15.

## What changed

The player can open the estimated visit in Sessions, choose **Choose days without times**, and select **All here** on the first date. A short report qualifies when there is one unconfirmed estimate carrying time on both dates and more than one whole-minute split can fit. Exact and presence-linked play, confirmed days and separately edited data stay protected. No new automatic assumption is made about a launch with no duration.

## Browser timing

The first Chromium run passed the iOS layout. The server test read an empty list after the click because it sampled before the asynchronous editor was ready. It now waits for the second amount to be visible, checks both initial amounts, waits for the updated preview and checks both new amounts. It also verifies the confirmed date and the full game total after Save. The production code is unchanged by this test correction.

## Checks

- Six new examples failed before the change. The server run passed all 259 checks across placement, corrections, streaks and simulations. The replay for 2176 confirmed that the corrected library keeps all 6,998 minutes, restores 36 played days and matches the real 11-day streak.
- The API tests cover partial answers, the maximum that fits, stale edits, pruned sync IDs, note retention, preview, commit and Undo. Two browser cases exercise the six-hour example on a 360-pixel phone using the shared iOS and server layouts.
- A separate comparison used 300 additional 45-day histories without live play. Incorrect longest streaks went from 45 on #209 to 32 on #210. Sixteen were closer and no length was farther away. Exact day counts still differed in 55 histories. These are raw estimates before any corrections.
- The change adds a way to correct ambiguous data. Existing records are untouched until the player saves a choice. The server and TestFlight installations have not been changed.
