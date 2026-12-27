# Secret trophies

December 27, 2026 · Vestigo server · [Roadmap #580](https://github.com/cmgfender/playtracker/issues/580)

Open Trophies → Trophy case → Secret trophies. The collection has 100 discoveries. You can earn them with manually recorded history. No linked account or particular console is required.

| Theme | Cards | What counts |
| --- | ---: | --- |
| Calendar | 12 | Known play days |
| Clock | 12 | Precisely timed sessions |
| Rituals | 14 | Returning to the same game |
| Variety | 12 | Daily lineups and timed sequences |
| Wordplay | 12 | Title patterns |
| Title pairs | 12 | Words from two different games on a single day |
| Credits | 14 | Known dates for starting or beating a game |
| 100% | 12 | Completion dates and related events |

Switch themes to see your progress in each. The first hand mixes themes and gives priority to today’s clues and near misses. Turn over a card for a riddle, ask for a more specific clue or turn it back over. Shuffle brings unseen clues to the front. Earned cards show the earliest qualifying event and link to the games behind it. Both lists open six cards at a time.

## History rules

- A recorded session gives a play day. A window counts only when it stays within a single day. Clock clues require exact start and end times consistent with the recorded duration. A session ending exactly at midnight stays on the previous day.
- Finish stories use full start, beaten or completion dates as appropriate. Partial dates, future endings and estimated play never supply a missing day. A known 100% date can count on its own.
- Copies of the same game count once toward daily variety. A title containing both words cannot make a pair on its own. Title pairs use whole words and the current titles in the library.
- Each discovery counts once per library. Hidden games, excluded copies and inferred play stay out. The page recalculates after corrections without writing to the library. Ordinary medals and platform achievements keep their own totals.

## Verification

- All 118 focused server tests passed in both America/New_York and Pacific/Auckland. Each discovery has a separate example that starts locked, earns the trophy, excludes and restores the evidence, and hides the game.
- In one combined library all 100 appeared, all disappeared when the games were hidden and exactly the same 100 returned when the games were restored. Correcting the New Year session removed only the year crossing because a separate session still crossed midnight.
- Extra checks cover duplicate titles, partial matches, corrections that break play patterns, overlapping sessions, calendar boundaries and a missing timestamp.
- Browser checks cover all 100 face-down and earned cards, eight filters, keyboard use, enlarged text, long titles, game links, retry and an older server. The earlier draft failed checks for type sizes, corner sizes, design consistency and hover behaviour. The card styles now use the shared scale, icon and weights. Hover motion requires a hover device and motion enabled. All nine focused asset and style checks passed on Node 24.
- Tested together with #581 and #583 on the [#578 candidate](https://github.com/cmgfender/playtracker/pull/578) at `995c88a`. All 761 selected server and related checks and 36 browser checks passed with no skips. Counts overlap the focused runs.

These checks used synthetic data and in-memory HTTP. Phone previews show the mobile web interface. No live accounts or physical devices were involved.
