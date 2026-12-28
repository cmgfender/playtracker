# Playtime corrections and release day

All reproductions used synthetic games and a disposable database on c8733d5.

| Reproduction | Previous result | Required result |
| --- | --- | --- |
| Edit 600 minutes of past play with null, empty text, whitespace, false or an empty list | All 600 minutes removed | Refuse the edit and retain the original history. Explicit zero and Undo still work. |
| Stop a 90-minute timer with `1:30` | One minute saved and the timer cleared | Refuse the correction and leave the timer running. |
| Edit 50 minutes with `1:15` | One minute saved | Keep the session and its note unchanged. |
| Submit a list, a flag, trailing text or a fractional minute | A different amount could be saved | Validate the complete value before writing or previewing. Decimal hours and numeric strings representing whole minutes still work. |
| Enter 1,441 minutes on a single 24-hour day | The window ran into tomorrow | Require times for overnight sessions. Check the actual local day's length on create and edit. |
| Start at midnight on release day | Refused until 00:01 | Check the true start. Keep any extra seconds needed for minute rounding on the same day. |

Five new regression tests failed before the changes. The focused suite passed 48 of 48 after the fixes. The wider run on Node 26.15.1 passed 870 of 870, including timer, session edits, older games, playthroughs, history, Steam sync, Home Assistant and library corrections. No skips or cancellations.

The local run used in-memory HTTP streams for loopback and simulated provider replies. An initial run could not open the Steam fixture's direct HTTP connection. The rerun routed that client through the same streams. See the pull request checks for the normal network stack and browser suite.
