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
