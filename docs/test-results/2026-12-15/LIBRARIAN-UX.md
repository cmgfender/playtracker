# Librarian usability review · December 15

The release stays on hold. These tasks use test libraries. They have not been observed with independent first-time users or on the owner's iPhone. The [initial rescan](LIBRARIAN-RESCAN.md) documents the underlying copy and date fixes.

## What someone needs to know

A person can start with a name, a console, a mistake or nothing more than a memory. The first decision is which game they mean. The next decision is what they want to change. A successful save alone does not establish that they chose the intended game, that the hours landed in the right place or that a mistaken change is reversible.

| Starting situation | Friction or mistake found | Change and verification |
| --- | --- | --- |
| I beat something called Smash Brothers | Choosing the right tool and console came before naming the game | Search on Librarian home accepts partial names and aliases. Save just the win and confirm zero invented minutes and no finish date. |
| I played GoldenEye on two consoles | It was hard to distinguish an existing record from an addition | Show Xbox and Nintendo 64 separately with different actions. Check both after saving and ensure there is no second offer for N64. |
| My Xbox hours look wrong | A crowded list mixed copy actions with game-wide tasks and technical terms | Group actions by purpose and system. Open Correct hours, change the value, cancel and return to the untouched copy. |
| I started with the wrong console or year | An empty result gave no way to follow a match on another system | Offer the matching system or all years for the current title. Preserve the search and clear the conflicting filter. |
| I entered a negative number, switched consoles and left | The error could be off screen and the home screen did not show unsaved picks | Focus the field, link it to the message and offer Continue on home. Keep the picks in memory until save, sign-out or reload. |
| A second device added a game during review | A generic error left no clue which game was blocking the save | Return the offending row and focus Remove. Refresh after removal, preserve the other picks and require a new preview. |
| My old Melee play begins in January | The prior estimate was hard to recognize or check | The home alert opens a date comparison. Cancel preserves the old dates. Apply keeps 600 minutes and Undo restores the old range. |
| I couldn't find a game so I typed it | A partial row with no title was silently ignored | Carry the search to hand entry. Focus a missing title before preview. Editing a reviewed value disables saving until reviewed again. |
| I have dozens of start dates and my filter finds nothing | Hidden selections can cause surprise changes | Start over from the empty result. Verify twelve rows appear and no hidden selection can be applied. |
| I use a keyboard or larger text | A stale result could point to another game while typing | Remove old links immediately, use Down to focus a result and Escape to clear. Check width at 320 pixels with doubled text. |

The browser file is [ui-e2e-librarian-journeys.test.js](../../../test/suite/ui-e2e-librarian-journeys.test.js). Each task runs in server and iOS modes in Chromium with separate libraries and browser contexts. The PR tracks results for the latest revision. The iOS mode here exercises the shared web interface and engine routes.

## Further defects and checks

- The 375-pixel walkthrough hid Played and Beat it below system selectors even when the user had already chosen the exact game. Single-title links now lead with the game and have a separate Browse other games action. At 320 pixels the manual Xbox/N64 walkthrough recovered from negative hours, continued a draft and showed 1h 30m beside 0m after saving. The overall 101h 30m was rounded to 102h. The home and finder totals now use exact time.
- Four tests failed before correcting manual entry on both runtimes. A year before Melee launched went through and a year-only Metroid Prime estimate generated January play. The manual and game-page routes now check a unique built-in title and system together. A partial launch year counts toward lifetime hours and preserves the finish year without inventing daily play. Unknown titles, unrelated editions and ambiguous names cannot establish a release day.
- The wider suite exposed a console fixture with Super Mario 64 play before release and missing daily play for the original Oblivion on Xbox 360. Corrected the fixture start, preserving the generation and era assertions. Added the [original shipment date](https://www.gamespot.com/articles/oblivion-ships-to-stores/1100-6146210/) to the platform-specific calendar. All 67 relevant checks passed. The expanded local run passed 474 tests in 70 suites and six asset checks passed separately.
- The home finder checks the local library and built-in catalog. A failed lookup offers a retry. It does not label the library empty on a request failure. Connecting IGDB remains optional.
- The browser scenarios simulate user actions. Physical keyboard and screen reader behavior, real IGDB results for other regions and unscripted first-time use remain separate checks. This is not a production sign-off.

## Following the saved game

An eleventh journey now follows a saved win into the game page, chart and progress editor. No live libraries are modified.

- Cancel previously dropped the person into Library review. Home now opens the editor in place. On a narrow screen, cancel returned focus to GoldenEye with the query and Xbox total unchanged.
- A manually added game could claim it had been opened 25 years ago, or that a platform had reported the hours. Show the remembered year and identify the estimate. A win without hours could say it had never been played. The finder, game page and editor recognize the play and distinguish unknown time from a measured zero. Let long console names wrap. Missing game details are now labeled optional.
- Opening Melee after saving confirmed a December-only chart but also exposed a shortcut that could promote a chart boundary into an exact start or finish. It now keeps year precision. Explicit corrections supersede estimates. Original-edition plays cannot provide exact clues for a remaster. Chart bounds cannot stamp a recent status change as if a session had been recorded.
- The progress editor accepted 1997 on a GameCube Melee copy. The server now checks progress and manually adjusted history, including split intervals. It uses the earliest applicable release when all counted copies are known, respecting partial dates. A date actually entered before launch disables Save. The explanation appeared off screen at 360 pixels, so it now appears at the relevant field. A year without a month or day remains valid.
- The first run of ten new browser journeys passed 18 of 20. Both timeouts came from a test looking for the wrapped year picker as label text. It now uses the combobox role and name throughout. A local expansion including imports, library edits, history and Undo passed 777 checks with zero skips. A further six date checks passed, including rejected previews and writes. See the PR for the full run on the latest code. Checks overlap.

## Typing the names on screen

An independent run used each title and alternate spelling with both the internal system key and the visible picker label. In each runtime 27 of 666 manual previews accepted a year before release. PlayStation (PS1), Genesis / Mega Drive and Phone or tablet were treated as custom hardware. The parser now recognizes the names it displays, including Somewhere else. An automated regression covers the full list and the picker’s explicit PS1 label.

The same run then passed in server and iOS modes. All 666 manual previews and all 299 Remember previews refused early years in each mode. Two additional batches per runtime saved the whole catalog as wins without hours and as hours without dates. Both kept those games marked played, created no daily chart entries, triggered zero false finished-without-play findings, and could be undone.

## A 5,000-game collection and dates from a file

- Remember failed to open twice on the local Node 23.9 build. SQLite reported a finalized statement while it scanned copies. The reader now retains the statement while its rows are consumed, including on Checkup and the import lookup. There is a regression for a match at the very end of 5,000 rows.
- Import retained 715 first plays but Checkup offered zero. It was looking only at platform timestamps. It now reads the file evidence for imported copies. A file date starts unchecked. Where several kinds of dates are available, Filters → Date source → Imported file lets you work through just those games. Changing a filter clears the selection.
- A second Melee case reproduced the January bug via file import. The original 600 minutes ran from January through December. On repeat the chart began December 3 and ended December 31 with the same 600 minutes. Checkup, Apply and export keep “2001” as a year. A file specifying January 1 explicitly still supplies a day. Legacy files did not distinguish an exact first day at local noon from a whole month or year. In that ambiguous case Checkup uses the coarser date.
- An N64 GoldenEye file dated entirely in 1995 used to chart all 45 minutes before launch. A Mario 64 import spanning August to November 1996 started too early. Automatic estimates now respect the known system release. A contradictory range stays out of the chart with its minutes in the total. Both copies are flagged, preserving the original day or month for review. A start after a last play also cannot be approved as a start date. No automatic edit of recorded sessions or rewrite of existing libraries.
- A separate import stress test used 5,000 titles, including Japanese, French, Arabic, punctuation and an unusually long title. In server and iOS API modes the shelf opened, all seven lookups found the game, the queue contained 715 distinct start dates, and adding 30 minutes on N64 kept the Xbox copy at 601. Undo returned exactly 5,000 games and 22,766 minutes with no invariant violations. This also passed under increased garbage collection pressure.
- Five focused checks passed locally, covering the late match, both import scenarios in both API modes, retained minutes, precision on export, changes and Undo. Browser coverage exercises a mixed queue, filtering by file, changing a single date and leaving the other two empty. Full-suite results are tracked on the draft PR.

## A change waiting below the fold

At phone width a mix of two imported dates and one manually added play opened with “Add 1 start date” already active. Both visible boxes were empty. The selected game was below the screen. The old browser test actually required this default.

All Checkup dates now start unchecked. “Review start dates” explains what to do. Select page still works for a whole batch. The action bar names the game when just one is selected. Both the existing platform flow and the new mixed list now assert that no action is ready at first.

Manually repeated at 320 pixels with synthetic data. All three opened unchecked. Selecting the page chose three. Filtering to Imported file removed every selection. Picking just Melee named it beside Add 1 start date, the list count went from three to two, and Undo restored it to three.

Local service verification passed 785 tests in 109 suites without skips. An overlapping set of 41 checks per time zone also passed in Los Angeles, New York, Kiritimati, Berlin, Kolkata and UTC. These use the server and iOS API modes on the Mac. They do not establish device behavior.

## Playing for just one day

A 30-minute Super Mario 64 play dated September 27, 1996 saved with no chart entry. Both date-only inputs had been read as the beginning of the day. An end date now includes that day through the last millisecond before the next local midnight, capped at the present for today. The parser rejects tomorrow. Explicit timestamps keep their time of day.

The local regression group passed 125 checks including the day before, on and after each of the six known offline launch days, both ways of adding games, Undo, spring and fall clock changes, today and tomorrow. A separate run in Los Angeles, Kolkata and Kiritimati exercised 36 combinations per API mode per zone. All six games could also be saved in one batch, including two different God of War releases, with 720 minutes in total and none before launch. Undo returned to an empty library.

## I beat it, kept playing, and have no idea when

The original choices lost what happened after the ending. A person could give the impression of 100% completion or get asked for a finish date they never gave. Remember old games, manual titles, adding another play and correcting an existing play now keep the extra detail with that play. “I kept playing after I beat it” and “I got 100%” are independent. Hours mean the total including time after the ending. The later play date cannot stand in for a finish date. No date means no calendar activity and no hours means no invented minutes.

On a narrow screen, choosing Beat it still led to “Just remember playing?”, a wall of fields and no clear way to check the result. The outcome now reads back as a sentence. Year and hours are optional under one disclosure. Review spells out what will be saved. A single save offers View game and Undo. A search for a saved memory with missing time shows Hours unknown and offers Add hours. The game no longer warns about the deliberately missing date, repeats the same verdict or shows an empty session section for a play added from memory. The date can still be edited.

The separate add-play path also used December 31 for “a year or two later” when that year is still in progress. Its upper limit is now today.

Local checks cover eight outcomes, three levels of date knowledge and three choices of time in each API mode. They include saving, correcting, Undo, repeated CSV and JSON imports and rejecting inconsistent combinations. Manual phone-width checks used synthetic data, including finding Melee from a partial name, saving without a year or hours, opening the game, adding hours later and undoing the correction. These are developer walkthroughs. First-time use by someone unfamiliar with Vestigo and physical iPhone behavior still need observation.

## Session selection during search

One browser run timed out trying to review two deletions. Typing the same search again could schedule a reload that wiped out a new selection. The same trimmed search now keeps the selection. A different search immediately clears the selection and disables the stale rows until the new list arrives. The regression checks both paths before reviewing and undoing a deletion.

## Returning from View game

A phone-width walkthrough found two “Add play” buttons. Tapping a saved memory opened “What is this copy?” with 0m instead of letting the user add the time they now remembered. The game and Librarian now share the same editor. A single saved play without hours has a direct Add hours action beside Log a session. Each counted memory opens its own hours. Moving it or changing how it counts is still available under Fix this game. An empty minutes or hours box needs no zero when filling in missing time.

Saving 25h 30m, changing to 20h and undoing restored 25h 30m with the win intact. The old correction panel rounded it to 26h. The play, correction and date sheets now use the exact total. The page no longer suggests a tracking start for a game added solely from memory. A previous save notification covered the next form on narrow screens, and two Undo buttons could stack. Earlier success messages now stay out of the time and date editors. Errors remain visible. The latest Undo stays available and previous changes are in Recent fixes.

## I only remembered the year afterwards

The original editor demanded start and end dates and could describe a personal recollection as hours reported by a platform. Add year works before or after adding time and is separate from the finish date. Change year can also leave it unknown again. An exact-date editor is available when there are hours to place. A year edit checks for a stale play, uses that copy’s launch, keeps total hours, and never rewrites the status or finish date. Recorded sessions, exact windows and multiple stretches are excluded from the year shortcut. Corrections to hours cannot put more time in a year than fits after release.

A 360px walkthrough exposed a contradictory preview saying the dates would stay the same. It now describes the chosen year and puts actual changes to the chart under Chart changes. Tested a win with no date or time, adding 2001, adding only 30 minutes, then removing the year. The 30 minutes stayed in the total. Separate offline-engine checks restarted after each save and Undo with no year, 2001 and 2006. All 1,530 minutes for the release year fell in December 3–31. The PS2 browser check expected the old single line. It now checks the title, system, win and year with time separately.

## Export and restore

The local 2,000-game export terminated during streaming. A forced garbage collection between chunks reproduced a finalized SQLite statement on Node 23.9. The JSON and CSV readers now hold their query through iteration using scanRows. The same forced-collection probe returned 2,000 games for each. Tests also interrupt an export and check subsequent database access.

Reimporting SSX on PS2 lost the remembered year 2000 because there was no precise release day to put in the chart window. CSV and JSON now carry the year and release precision separately from timestamps. Repeated server exports into the iOS API retain SSX’s 450 minutes off the calendar and Melee’s 60 minutes in December, without a second copy or a made-up finish date.

## Release checks on the combined changes

The 320px PS2 walkthrough found two SSX labels in Review. One came from the decorative fallback cover and one was the title. The test now checks the named Edit SSX action and visible title separately, followed by system, result and time. It still checks navigation and the saved library total.

The local Node 23 upgrade rehearsal lost the export on the old revision before the candidate started. On Node 26.15.0 the rehearsal using the deployed base (3024ce7) passed. A 5,000-game database kept its sign-in, notes, session minutes and totals through interruptions at entries 1, 200, 600, 1,000 and 1,200, retry, restore and restart. The disposable HTTPS, server login bridge and offline cache checks passed too. No production server or tester data was modified.

## Changing time zones and crossing midnight

A second device in a different zone could put Melee on December 2 or GoldenEye on August 24, or move the end into the next year. Sixty of 72 transfers failed the release-window check. Restoring a remembered year now respects the local release and year boundaries, including the display on Game. A year without a known launch day stays off the chart in the release year. Exact sessions keep their timestamps.

Retested JSON and CSV between every pair of UTC, Kiritimati, Los Angeles, New York, Kolkata and Berlin. All 72 transfers passed after importing each file twice. Separate tests move the exported year by 22 hours in either direction and preserve a 37-minute session in JSON. CSV carries totals. The initial exact-session test used only an end time. The fixture now supplies the required start time and checks the exported end and duration.

The [overnight server check](https://github.com/cmgfender/playtracker/actions/runs/49678124640) started before UTC midnight and reached Home after it. The test expected a play seven days ago using the previous date. Home correctly said eight. The fixture now counts back seven local calendar days when it creates the play. The exact wording check is unchanged.

## I played it at launch and beat it much later

The shelf and hand-entry forms treated Year played as a finish year when someone picked Beaten or Completed. They could also date a Dropped status. This was an assumption in the tests as well. Both forms now offer a separate unchecked choice, for example “I beat it in 1996”. Review says when the finish date is unknown. Changing the result or year clears the choice. A player who kept going can still explicitly confirm the year they won. Existing saved dates are untouched. Older clients omitting status_year keep their prior behavior.

All 88 focused catalog, memory and scenario tests passed locally. Two additional tests in both API modes exercised 40 combinations of hand entry or shelf, result, continued play and confirmation through preview, save and Undo. They also rejected 10 mismatched confirmations. Browser cases exercise Super Mario 64 at launch, changing Melee’s year and result on a 320-pixel screen, and a title missing from the catalog.

## Follow-up on an unknown finish and shared chart verification

At 320 pixels I saved three hours of Melee with no win date. Review and the saved confirmation said Finish date unknown. The game page correctly had no finish date, but immediately asked for it and suggested 2001 for both completion dates. For a game played solely from memory, leave the progress rows editable and keep the chart year out of the finish hint. The new journey follows View game and checks both rows and the absence of a warning.

[Server run](https://github.com/cmgfender/playtracker/actions/runs/49681289607) had six old walkthroughs relying on an inferred win year or the previous review text. Use the explicit confirmation when recording Mario’s 1996 finish. Check the SSX sentence with its unknown finish date. Both new journeys passed on the server and in iOS mode.

The Apple TV January leader test tried to take an unplayed game from the demo. On December 16 UTC there were none. A January-only race also cannot have a January winner outside the annual top six. Freeze the test’s reporting date and give it an independent guest title.

A separate local check returned HTTP 500 for /showcase on Node 23.9. Under a 1 MiB semi-space the timeline reader in insights.js reported a finalized statement during iteration. Shared scans now hold a reference to the statement through the life of its iterator, including queries with bound arguments, and release it on collection. The same problem can affect the stats, milestone, achievement, showcase and history readers. No change to the shipped Node 26 runtime or to the SQL.

All 49 chart and achievements tests passed under the same UTC and 1 MiB semi-space settings after this change.

## Container ownership verification

The [full Node 26 suite](https://github.com/cmgfender/playtracker/actions/runs/49683169711) passed 2,813 of 2,814 checks with no failures. The one skip requires container root to exercise data ownership and privilege drop on startup. All 42 Librarian browser journeys ran. Lint and the shared engine passed. The following CI-only change runs that skipped check separately in a local build of the Dockerfile on the Linux runner. It has no network at runtime, uses a temporary folder and a read-only test file, and does not log in to a registry or publish a build. It requires one actual passing test so a renamed or skipped case cannot silently succeed. The iPhone pin d3c386d has identical server sources, web assets and Dockerfile.
