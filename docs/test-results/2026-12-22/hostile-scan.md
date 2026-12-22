# Hostile scan of the server and the timing engine

December 22, 2026 · Based on 1.0.15 · Made-up libraries and simulated platforms only

Every fault below was reproduced on 1.0.15 first. Each fix has a test that fails without it.

## Hours that were wrong

- **An empty answer could double a game.** Steam, PlayStation or Nintendo answers 0 once, then a total a little under the old one for a day. The engine took the 0 as a new starting point and counted the whole library total again: 1,831 minutes became 3,632, for good. A counter that climbs back now shows its old minutes, not play, when the platform's own last played says nothing was played, when nobody could have played that long, or when most of a large loss returns at once. A counter that really starts over still counts what is played on it.
- **A corrected total that returned in steps was counted again** on all four platforms. Same rule.
- **Guessed Xbox plays were never corrected.** When Xbox leaves out a game's minutes, a play is recorded at a guessed length. When the real total came back lower, the guess stayed: 720 minutes where Xbox had 630, 960 against 690 after three plays, and later play was not counted until it caught up. The guesses are now shortened to what Xbox counted. They are left alone after a counter reset, a correction by hand, or an import that raised the total.
- **Minutes could be in a total and in no session.** After days without a sync, a last play that ended seconds after they began had nowhere to go: 151 minutes were counted and shown nowhere. A new game split between today and earlier could also be a minute off.

## Times that were wrong

- Play that happened while the server was off was laid over another game's evening, by more than six hours in one case.
- Two games watched in one stretch and read together could share the same hours, depending on which was read first.
- An undated play could get an end without a start.
- A Steam game relaunched just before a sync lost its watched hours.
- A total 60 times too high became one sitting of 88 days that started before the game was owned.

## Values nobody can have played

- Dates that mean "none" (year 1, 1601, 1899, 1970) in a file or typed by hand spread one play over centuries. Each took 7 to 16 seconds of a frozen server.
- An achievement score or total past 2^53 stopped that account's syncs for good and broke the game, Checkup and TV showcase pages.
- An imported session could hold more minutes than its own start and end allow, or 10^15 of them.
- An impossible launch count refused a whole import or push.
- A platform called "constructor" broke Legends and the TV showcase.
- An Xbox row without a title id became a game called "undefined".
- A last played date in the year 9999 was accepted through the API.

## Backups

A backup whose own notes are damaged was restored without complaint and every page failed afterwards. It is now refused before anything changes. Other damage gives the same plain message instead of a server error. An upload the sender gives up on is no longer logged as a server error.

## Existing libraries

On first start after the update, once: placeholder dates and unreadable numbers are cleared, half times are removed, and minutes that were in a total but in no session become undated history. None of this changes a total. Xbox games with guessed plays are asked for their totals again, a few per sync, so **some of them can show fewer hours than before**. A game that already doubled is not detected, because it looks the same as a counter that really started over.

## Not changed

- One total that is far too high stays until it is corrected by hand. Vestigo never lowers a total because of one low answer.
- Two titles that differ only in an emoji style count as one game, and a title made only of "™" is empty.
- A game with 1,500 copies takes about 5 seconds per page.

## Checked and clean

- Packages: the server has no dependencies, no lockfile and no bundled code from others. The Docker image installs nothing. Lint and type checks are used in CI only, from pinned actions.
- All 160 routes without sign-in, damaged and oversized requests, zip bombs, path tricks, and about 15,000 mixed changes eight at a time: no server errors, and totals always added up.
- Nine strange game libraries, including 3,000 games of 5,000,000 minutes each.

## Verification

- 880 seeded timing worlds in 18 time zones on 1.0.15: 5 broke a rule, three of them worlds where every platform told the truth. All 5 pass with the fixes.
- About 580 worlds whose platforms answer from old caches, mix up seconds and minutes, use the wrong time zone, lose minutes or list a game twice. These led to the doubled game, the total that returned in steps, the shared hours, the relaunched game and the 88-day sitting. All of them pass now. Two other reports came from the test harness, which drops games from replies on purpose.
- 340 fresh worlds on the fixed engine: none broke a rule.
- 52 new tests: `test/impossible-values.test.js` (14), `test/sync-worst-cases.test.js` (29), `test/suite/xbox-guessed-play.test.js` (9). On 1.0.15, 41 of them fail. The other 11 guard what must stay the same.
- Full suite: 4,554 of 4,557 passed in one run. The 3 failures came from the one-time repair misreading a first-release library before its history was dated. That is fixed, and that file (81 tests) passes.
- The iPhone engine's 648 tests pass with this server code. Lint and type checks pass.

Run the focused files with `node --test test/impossible-values.test.js test/sync-worst-cases.test.js test/suite/xbox-guessed-play.test.js`.
