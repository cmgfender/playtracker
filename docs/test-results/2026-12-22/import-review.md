# Import review and recovery

22 December 2026 · Server and shared phone interface · Based on [the library and account changes](https://github.com/cmgfender/playtracker/pull/287) above 1.0.15.

## Findings and fixes

| What someone could run into | Change | Verification |
| --- | --- | --- |
| An unquoted decimal comma turned 12½ hours into 12. A comma in a game name could shift a number into the hours column. | Reject extra fields and show the source line, expected field count and quoting instructions before saving. Keep the draft text editable. | Fix the value in place, cancel, preview again, import, repeat and verify both games. Quoted decimal commas, semicolons and spreadsheet tabs still work. |
| An unfinished quoted note swallowed the following game. Duplicate headings replaced earlier values, including 18 hours becoming 1. | Reject missing or malformed closing quotes and duplicate normalized headings, including aliases for the same unit. Count physical lines even after a multiline note. | Checked CRLF, escaped quotes, inch marks, empty optional fields, multiline notes, blank lines and duplicate columns. Bad files request no recovery copy and write no games. |
| “Play Time (Hours)”, “Playtime (mins)” and “Seconds” could save zero. Malformed numeric groups such as “1 2” became plausible numbers. | Recognize common names and explicit units. Round seconds to minutes once. Validate grouped numbers before stripping separators. | Preview and repeat imports, including clock notation, thousands grouping and decimal commas. |
| Separate Hours and Minutes columns could quietly turn 2 hours and 15 minutes into 15 minutes. | Keep the existing exact-minute priority. If the two totals differ by more than the rounding in a Vestigo export, warn about the chosen minutes and show a one-column clock example. | The browser showed 15 minutes, then the person canceled, changed it to 2:15 and saved 135 minutes. Rounded exports produced no warning. |
| JSON booleans could become a title or a duration. A bad session could affect which copy was matched or be skipped without an explanation. | Check titles and durations before matching. Reject invalid session times, list affected games and retain valid sessions, totals and existing data. | Checked mixed JSON twice, including numeric title zero, booleans, arrays, malformed durations, invalid and future dates, and valid sessions. |
| A second tab, file change or restart could invalidate what the user had reviewed. A change during backup could get through. | Bind confirmations to the route, file and library version. Check before backup and again inside the write transaction. A stale review returns HTTP 412 and offers a fresh preview with the selection preserved. | CSV, JSON, GameTrack, Yamtrack and TrueAchievements. Checked duplicate confirmations, independent tabs, changed files, disk-backed restart, a real safety copy and an edit during backup. |
| An early version of this change still requested a safety copy for an expired preview. | Reject expiry before starting a copy as well as before writing. | A 16-minute-old preview requested zero copies. A fresh approval requested one. |
| A long first screen hid the main action. File hours could look like the lifetime increase even when some copies were excluded. | Put the picker and paste option first. Show distinct game counts, exact lifetime totals, the counted change and excluded play separately. Explain an empty media export. An uncertain receipt links to the library without retrying the write. | A library of 2,000 games plus a file of 1,000 with 500 overlaps ended with 2,500 games, 250,000 counted minutes and 62,500 excluded minutes. Reimport preserved totals and 2,000 existing notes. |
| At 320 × 568 the bottom tabs covered Import. Cancel and error handling lost the keyboard position. | Leave space for fixed navigation, focus the result, return Cancel to the source and respect someone who moved to the guide during a slow response. | Hit-tested the top and bottom of the button, then used Tab and Enter through preview, cancel, error, correction and receipt in both browser layouts. Updated the isolated preview fixture to model focus. |

## API behavior

Malformed spreadsheet structure now returns HTTP 400 instead of accepting a partial file. Short rows with missing optional fields still work. The preview response adds `library.before`, `library.after` and `preview_id`. The interface confirms with `if_preview`. Existing direct API callers can still import without an ID and do not receive the stale-preview protection unless they opt in.

Reviews are in memory, limited to the newest 16 per running app and valid for at most 15 minutes. A server restart, intervening library change or expired review can require another preview. The review cache retains digests and expiry times without keeping the uploaded file. A failed confirmation never automatically resubmits.

## Local evidence

| Final set | Passed |
| --- | ---: |
| Import, transfers, corrections and related regressions | 449 |
| Library, accounts, sync, history and Librarian | 1,760 |
| Browser journeys including first visits and import recovery | 193 |
| Additional browser checks for import and settings | 3 |
| Bundled phone JavaScript engine | 606 |
| Additional engine checks for confirmation, recovery copies, replay and relaunch | 4 |
| **Total** | **3,015** |

No failures, cancellations or skips in those final sets. Lint and type checks passed. The separate visual review covered 50 earlier states and 60 revised states across five widths from 320 to 1,440 pixels in light and dark modes. No horizontal overflow or invalid text markers were recorded in the revised states. The short-screen check used the app’s own scroll position.

An isolated copy with [the background Xbox change](https://github.com/cmgfender/playtracker/pull/286) at `a15eef4` passed 207 Xbox and import checks. Those checks overlap the main sets and are excluded from the total. That branch is separate.

Tests used synthetic data, local Node 23.9.0, Chromium and in-process HTTP fixtures. Browser phone layouts and the bundled engine leave native device behavior and actual background scheduling unverified. No live accounts, production library, hosted Mac or deployment were used.
