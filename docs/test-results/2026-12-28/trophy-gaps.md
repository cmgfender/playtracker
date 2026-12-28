# Trophy credit when syncs are missing

December 28, 2026 · Server · #725 at `1fd8fdcf`

A synthetic player logged five hours each weekday, then synced a different game after several days away. Its daily shares masked all 25 recorded hours for the weekly and monthly trophies. Even an excluded copy could hide the player's eight-hour day. The playtime itself remained in the library.

The calculation now subtracts only the shares that were included in tracked minutes. It matches the day, game, platform and basis when counting different games and regulars. A gap alone cannot fill a calendar or supply the last minute of a trophy. The existing streak rules and the saved sessions stay intact.

A separate JSON round trip showed that Friday the 13th could unlock only after importing the same library. A missing sync is stored as `gap` at home and `spread` on the receiving server. Secret trophies now leave both out. The test also verifies that all 60 minutes return.

The combined check also found a stale morning trophy. Changing only the confidence of a 7 a.m. start from exact to approximate kept the award visible. Changing that field now invalidates the counted session cache and, when necessary, its older portion. Both recent and historical cases verify withdrawal and reinstatement without a restart.

## Local verification

| Check | Result |
| --- | --- |
| New mixed-day and import cases against the original branch | 8 failed as expected |
| Same cases after the fix | 8 passed |
| Two confidence changes and the existing cache dependency check before the cache fix | 3 failed as expected |
| Final trophy, showcase, streak, restart, import, platform gap and cache checks, including the 10 new cases | 990 passed, 0 failed, 0 skipped |
| Lint of the five changed JavaScript files | Passed |

The new cases use isolated in-memory databases. The broader run used Node 26.15.1 with in-process HTTP streams for local server fixtures. No live library or provider was used. Browser, device and published builds are outside this check.

## Returning to a game

Four of twelve additional cases failed at `33455b809`. March 15 to March 15 could give no award at two years, three at five, or five at ten. A missing PlayStation sync on the day of a confirmed Steam return could suppress the return when the PlayStation copy sorted first.

The comparison now counts complete calendar years. For February 29 the first day that completes a year in a non-leap year is March 1. All copies share the previous distinct play day. Play in between still interrupts an absence even if its exact date is uncertain. The short check for recent play covers the same loop as #734 and avoids parsing dates altogether.

All 22 focused cases passed as part of a wider run of 1,010 checks with no failures, cancellations or skips. A temporary combined checkout including the new secret trophy and date changes passed 1,183 checks, lint and type checking. The runs overlap.
