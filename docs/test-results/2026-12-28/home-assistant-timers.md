# Home Assistant timer and console checks

Reproduced on disposable libraries with simulated Home Assistant events. All nine added cases exposed failures before the fixes.

| Scenario | Correction |
| --- | --- |
| An old pause or discard arrived after another game started | Carry the supplied timer ID through the integration. A stale ID returns 409. Reject conflicting IDs. |
| A game was hidden or removed while timed | Leave its timer for the owner. Omit game details from integration responses, including conflicts when starting another timer. |
| Power-off arrived before the current start | Ignore the older notification. |
| A device missed power-off yesterday | Accept a fresh start once the old span exceeds the existing twelve-hour limit. |
| The same on/off notifications arrived twice | Keep one unanswered question for that device and start. |
| A device clock ran five minutes fast | Check elapsed time after capping the timestamp at the current time. |
| Overlapping logs or a long pause suppressed a console question | Count distinct spans and limit them to recorded play minutes. |
| A timer or hand log was saved after the question appeared | Ask before adding the same time again. The existing confirmation can still add a separate play. |

Node 26.15.1 passed 97 checks with no skips or cancellations across Home Assistant, account copies, reporting, timers and concurrent devices. Tests used in-memory HTTP streams and simulated notifications. No real devices or production accounts were used.
