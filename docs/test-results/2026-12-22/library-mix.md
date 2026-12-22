# Vestigo · First visits to very different libraries

22 December 2026 · Local review on top of the previous first-run work and [1.0.15](https://github.com/cmgfender/playtracker/commit/863c054167b373e3aafb4cd9ea9bd13ab4758d1c). All records are synthetic.

## Data and account safety

| What happened | What changed | How it was checked |
| --- | --- | --- |
| Pause let a custom tracker keep writing. A late report raised 20 minutes to 80. A live update opened a presence record. | Reject account reports, live activity and single-copy total updates for paused custom trackers before any write. Explain how to resume and resend. Keep manual checks on scheduled providers available. | Both runtimes returned HTTP 409. A database comparison covered accounts, entries, games, sessions, presence and syncs. A second account stayed active. After Resume, two identical reports brought the total to 80 once. |
| Pausing mid-game left the old activity open. Resuming could show it again or bridge the break. | Close open activity at the last observation when toggling a custom tracker. Save a resume time with the account so the next live update starts a separate interval. | Two accounts playing at once. Only the paused account closed. Resume alone left it closed and fresh activity created a second interval. |
| Unlink warned of 0m when it would remove 12h 7m of excluded time. A different warning rounded 100h 16m down to 100h. | Show exact counted and excluded time separately. Name the data at risk and show a hidden-game count without titles. Hidden counted time is already part of the total. | Cancel kept the tracker and 727 excluded minutes. A mixed warning showed 100h 16m counted plus 12m excluded and no private titles. A separate unlink kept personal notes and a favorite. |
| Account cards counted copies while Library grouped titles. Hidden and excluded copies also made totals look inconsistent. | Provide distinct title and hidden counts plus excluded minutes per account. Preserve the existing entry count and removal guard. Explain smaller visible lists. | Compared account data against raw copies and the three visibility modes. Rechecked after report, exclusion, privacy change, pause, unlink and reconnect. Five trackers shared 31 titles each. |
| Two trackers named Family each had one game and two hours. A missing or lookalike name could also obscure the target of Unlink. | Label ambiguous names with the local account number in Accounts, Library filters, Edit, Unlink and account feedback. Keep the editable name unchanged. | Selected the second tracker, checked its game, switched to the first, canceled removal of the second and verified both totals. Additional cases cover blank names, full-width letters and names resembling numbered labels. |

**Integration change.** Custom tracker senders may receive HTTP 409 where previous builds accepted an update while paused. Failed reports are not queued. After Resume the sender should submit the latest lifetime totals again. These totals can include play earned during the pause. Send only current live activity. The original account lifecycle test seeded its history after Pause. It now saves history first, checks that a late report fails and verifies the full unlink and reconnect result.

## Finding the right games

| What happened | What changed | How it was checked |
| --- | --- | --- |
| A shelf showed 40 covers under a zero-game total because unplayed games were hidden by default. | Show the visible collection size and put Show all visible games above the shelf. Keep the saved preference. | Revealed 40 games at phone width and reloaded the page. |
| Skip to played games had no destination when the only played title was private. | Tie the shortcut and heading to the visible results, including when the shelves finish loading first. | Checked the empty grid and verified focus on the first result after unhiding it. |
| Selecting a tracker inside Library hid its unplayed games even though Games on the account card showed them. | Account and platform browsing include unplayed titles unless the user explicitly selects a played-only filter. | Two unplayed games stayed visible after reload. An explicit played-only filter still returned zero. |
| A private tracker looked empty. A mixed tracker showed 50m with no explanation of the other 99m. | Offer View hidden games or Include hidden games in the selected account. Keep other accounts private. | Opened just the requested hidden title and reloaded. The mixed tracker reached 2h 29m. No visibility flag changed. |
| Saved but excluded hours looked like missing data and invited someone to log them again. | Today, Library and You explain the excluded time. Distinguish completed games with unknown hours. | Checked two games with 727 excluded minutes and zero sessions. Also opened seven wins recorded by year alone. |
| Sync offered signup to a connected reporter and when account lookup failed. Paused accounts still advertised automatic checks. | Distinguish empty, unavailable, report-only and paused account lists. Show the applicable next step and hide ineffective bulk sync. | Checked the global control, the account page, simulated lookup failure, recovery and genuine first signup. |
| A 77-character tracker name ran off five screens at two phone widths. | Wrap instructions and account names within their containers. | The same ten visits now fit. Search also covered punctuation and multiple writing systems. |

## Verification

| Final suite | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Server and embedded runtime | 1,860 | 0 | 0 |
| Browser journeys | 393 | 0 | 0 |
| Related browser checks | 12 | 0 | 0 |
| Rebuilt iPhone JavaScript engine | 606 | 0 | 0 |
| Total | 2,871 | 0 | 0 |

The total includes 37 new browser cases covering 20 tasks and 10 new account inventory and pause cases. ESLint and the project type check passed. The rebuilt engine checksum matched the tested bundle and seven updated web assets matched the source.

The screen review is counted separately. Each pass opened 11 pages in fresh profiles for 14 libraries at 320 × 640, 375 × 750 and 1280 × 800. The middle size used the iPhone JavaScript shell. The 462 visits covered a multilingual collection, failed Xbox sign-in, a tracker awaiting its first report, private play, excluded copies, backlog only, all paused, year-only wins, an unlinked library, five family trackers, one heavily played game, overlapping console libraries, 800 manual games and 4,400 games with a partial Xbox import. The updated Accounts view was then checked again in all 42 combinations.

There were no final horizontal overflows, flagged clipped text, malformed values, page errors or unexpected HTTP failures in these visits. Three label heuristics flagged decorative cover links. Direct inspection found them hidden from accessibility and keyboard traversal beside named game links. This sample is not a screen reader certification.

Local checks used Node 23.9.0, Chromium, in-memory HTTP fixtures and synthetic provider responses. No external provider syncs, native UIKit or physical device checks, Node 26 run, public release, deployment or live library changes were part of this pass.
