# Home Assistant alongside live play

Ran with disposable libraries, simulated poll results, a simulated Home Assistant recorder and a delayed webhook. No personal history was used.

| Check | Result |
| --- | --- |
| The same Xbox account reports one title on PC and console | Previously two live rows and 62 minutes. Now one row and 31 minutes. The console takes precedence over a possible Steam echo. |
| A Steam game also reported on Xbox PC moves to Xbox console without an empty poll | The console now has its own span and keeps its minutes. |
| Two Steam accounts playing the same title, Xbox PC echo, Xbox console and two sensors | The people remain separate. Only the duplicate PC observation is hidden. A sequel retains its own time. |
| Two sensors finish before a first Steam title is imported | The overlapping session waits. Either Steam counts it or the sensors count it once after disconnect or a successful sync with no match. Older play and other titles still import. |
| A first sighting has only one poll | The starting instant is enough to hold a matching play. A stale observation releases it. |
| A timer is saved, discarded or already paused | The overlapping sensor waits, recovers after discard and leaves a saved session alone. A later sitting outside the paused timer still counts. |
| Device changes during a poll | Two notifications lead to one later check, respecting the existing 45-second minimum. A new regular poll, reset, pause or restore cancels queued work. |
| The outgoing webhook is slow | The next snapshot reflects the remaining game and timer. Pausing the timer leaves the game, and stopping that game clears the list. Snapshots add no minutes. |

The push API also runs alongside the platform scheduler. Four tests hold a platform poll open, report a newer game or stop from an automation, then return a stale start, stop, failure or unverified reply. Only the next fresh poll can replace the push. An invalid push cannot stop play or supersede a real answer. An empty list still stops that account. The polling interval accepts whole seconds from 1 to 86,400.

A custom tracker and the recorder reported one 45-minute sitting. The sensor used to arrive first and the same game gained 90 minutes. A report for a different title also released it too early. The sensor now waits on the specific title, and can still count the play if the tracker never reports hours. Two independent automation accounts with identical game IDs retained their own 30- and 45-minute sessions after repeated reports.

Twenty-one of the 27 new cases failed on c8733d5. All 1,020 local checks passed on Node 26.15.1. A combined run with #608, #611, #612 and #615 passed 3,232 checks. Another 317 passed with the overlapping changes from #598 and #627, including the parallel poll test. Counts overlap. Local HTTP tests ran over in-memory streams.

The server re-reads the contributing sensors while a title is unresolved. A first sighting or paused timer can hold a match for up to a day after the last observation or pause. Recovery depends on Home Assistant retaining those state changes. No past sessions are rewritten.

## A single event followed by a late total

A sensor starting a few seconds after the automation could turn 45 minutes into 90. A stop can close the observed interval at half the polling period. When the total follows, some of the credit can be placed just before the observation and the rest assigned to the sync window. Waiting for the total alone did not prevent the duplicate.

Use the existing five-minute sitting gap for a single observation. Check the same game, the linked custom event and the credit in that one report before accepting it as a match. A short report, a sequel, a later sitting and a report without a matching live event all kept the sensor play. No minutes are assigned merely because the observation is pending.

Seven of the 18 new checks failed on c59bc7c. Tested all three arrival orders at four offsets, plus six separation checks. All 464 checks across 18 files passed with no skips, using Node 26.15.1 and disposable libraries. The combined sensor file with the other pending changes also passed 48 checks.

## Staggered sensors and immediate reports

With two sensors and a tracker, eight of 216 synthetic schedules produced a duplicate when a report arrived immediately or the stop never came. With a second sensor shifted one minute later, another 28 of 216 schedules failed before the separate sensor readings were checked. The checks now compare overlapping play against the linked report, measured from its own start. Closely overlapping sensors must be covered for at least the longest whole reading. A shorter report alone cannot erase the sensor session. With no matching tracker the full union is preserved. A separate three-minute play starting just as the tracker finished still counted.

Run the extended test with Node 26 from the project root.

```sh
VESTIGO_SENSOR_SWEEP=1 node --test --test-isolation=none test/homeassistant-play.test.js
```

All 55 tests passed on the updated branch with no skips, including 2,844 combinations in the sweep. Durations ranged from 3 to 180 minutes. The sensors started up to four minutes early or just under five minutes late. Cases include only one observation, repeated observations, a last observation, immediate and late totals, a missing stop, and repeated imports after two days. Only overlapping sessions were included in the sweep. Separate controls check non-overlap.

A separate combined run passed 996 checks across 58 files with no skips, including ActivityWatch, Chess.com, Online Go, RescueTime, mixed accounts, retries and incomplete history. This used in-memory HTTP for route tests and synthetic data. This is forward protection, not a repair of earlier totals.
