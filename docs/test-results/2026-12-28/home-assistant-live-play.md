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

Thirteen of the sixteen new cases failed on c8733d5. All 1,009 local checks passed on Node 26.15.1, including Home Assistant, presence, timers, account lifecycle, Steam, PlayStation, Xbox and reporting. The overlapping files from #598, #611, #612 and #615 also passed 150 focused checks together. Counts overlap. Local HTTP tests ran over in-memory streams.

The server re-reads the contributing sensors while a title is unresolved. A first sighting or paused timer can hold a match for up to a day after the last observation or pause. Recovery depends on Home Assistant retaining those state changes. No past sessions are rewritten.
