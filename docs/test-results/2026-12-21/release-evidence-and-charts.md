# Library review and chart checks

December 21, 2026 · local candidate against 1.0.13 · Node 26.15.1

## First pass

- A shared IGDB identifier could bypass the title and edition checks. A test build, sequel, remaster or reboot could be presented as verified. Review and Duplicates now use the same suggestions. They check title, release and hardware evidence and label a shared listing as a possible match. Alternate names need review. Matching releases behind an incompatible first entry stay available. Explicit manual grouping is still available.
- A suggested merge could be previewed and then ignored while another view still held the preview. The suggested action now checks dismissals and release evidence again when saving, including after the backup step. The tests cover unaffected copies, Undo, a stale preview and groups larger than 50.
- A newer catalog edition could be used to judge older play. Checkup now accounts for different edition names, incompatible hardware and older same-name releases. An explicitly saved play between a catalog date and the North American reference gets a regional explanation. A full-year estimate still uses the existing individual repair preview. No dates are rewritten on upgrade.
- Rounding each fraction of an estimated session separately made chart bars disagree with their totals. Charts and the calendar now allocate whole minutes from the same ordered day rows and carry fractional minutes forward. Stored sessions are unchanged. The randomized test now requires exact sums for the chart, estimates and individual bars.

## Reproduction

The first 15 cases in the three original test files produced 15 failures on the original source. Those cases passed on the candidate. They run against disposable libraries in the server and embedded runtime configurations. The chart fixture splits six records across year boundaries. Before the change it displayed 42 minutes for 36 saved minutes.

```sh
node --test test/chart-minute-balance.test.js test/librarian-copy-date.test.js test/librarian-shared-match.test.js
FUZZ_FROM=273 FUZZ_N=20 FUZZ_STEPS=350 node --test test/fuzz-ops.test.js
```

Local requests used paired in-memory HTTP streams or a direct test transport. No external account or credential was used for these cases. A JavaScript embedded runtime test does not verify a native phone build.

## First results

| Check | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Librarian, chart and correction coverage, including the 15 new tests | 550 | 0 | 0 |
| Library, history, sync and account coverage | 915 | 0 | 0 |
| Randomized suite with exact totals, seeds 273 through 292 | 22 | 0 | 0 |
| Interrupted Xbox upgrades | 4 | 0 | 0 |
| Session timing replay | 4 | 0 | 0 |
| Checkup and Duplicates wording and action checks | 3 | 0 | 0 |

The randomized group exercised 7,000 operations. Each upgrade started on a different server version from 1.0.9 through 1.0.12, retained 47 personal records and recovered all 1,005 synthetic titles. The timing replay passed both insertion orders on Steam and Xbox. Page-function checks exercised the actual templates and decision logic without rendering a browser. The final wording change explains why an alias appears in review. Its page checks and lint passed. All server source and tests stayed unchanged after the two larger groups. Repository lint and the JavaScript type-check command passed.

The upgrade, timing and page-function simulations used separate local harnesses. These groups are not a substitute for the full browser suite, Apple hardware, or verification on a deployed candidate.


## Follow-up on review choices and playtime

- A merge preview could still be saved after someone chose Keep as is or Later elsewhere. Duplicate suggestions and the review count could also disagree. Both views now respect a decision even when the pair changes order or gains a catalog match. Saving checks the decision again after the backup step. Reopen restores the choice. Deferred decisions expire without a sync. A stale recommendation to stop counting a copy also fails after the user keeps both.
- A hidden game could return through the similarity search. Manual matches on one catalog ID could pair a game with its sequel. Suggested merges now reject hidden games and mismatched title numbers. Regression cases include Risk of Rain and Risk of Rain 2.
- Independently rounding stacks could put six simultaneous one-minute records on one date and none on the next. The initial test used manual copies by mistake. The corrected setup verifies both Steam and Xbox. The previous candidate returned 6 and 0. The revised calendar returns 3 and 3. Calendar subtotals and stacks now share the fractional minutes, including running subtotals within a month and year. The calculation leaves saved records alone. Tests also check 30 half-minute days and 2,000 generated calendars.
- File metadata changed after Settings displayed the backup list. The old test compared the delete request with a later lookup. The timestamp change could also make the message claim that the file had been replaced. The message now reports a change and confirms that nothing was deleted. The browser test deliberately swaps out a disposable backup during confirmation and checks the version seen by the user. The first request must return 409 and preserve the replacement. A fresh confirmation must send its new version and succeed.

### Follow-up results

The local comparison used server fab3c66 and the iPhone source at 98f3ec4 with the candidate substituted for its older server pin. The checks below cover the revised candidate. Counts from the earlier pass overlap and are not added.

| Group | Passed |
| --- | ---: |
| Library, duplicate handling, title rules, backups, statistics and performance | 602 |
| iPhone JavaScript engine, including restart and timing comparisons | 606 |
| Sign-in bridge and TLS sessions | 42 |
| Browser journeys in server and embedded configurations | 76 |
| Upgrade, timing overlap and page checks | 11 |
| Random operations and invariants | 10 |

All 1,347 cases passed with zero skips, cancellations or failures. The randomized group included 2,800 operations with seeds 293 through 300. The server group includes the 2,000 generated calendars. Each of the four upgrade simulations recovered 1,005 synthetic Xbox titles and retained 47 personal records. Lint and the repository type check passed. Existing Mac host fixtures also passed 27 checks and a separate Undo, termination and restart sequence.

Browser checks used locally installed headless Chromium. Requests ran through paired streams and Node HTTP processing. The TLS fixture checked a temporary certificate, including rejection of an untrusted certificate. No listening port, real provider login or production database was used. The Mac host fixtures exercised the candidate bundle using JavaScriptCore. These results do not verify a signed build, a physical iPhone, or native iOS simulator screens.
