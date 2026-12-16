# On This iPhone — live status and background work

December 15, 2026. Disposable local libraries, fake Steam, no Vestigo server.

- The iPhone engine displayed a stored observation as live for up to 20 minutes after its last poll. Nine regressions reproduced the stale state after pause, turning off tracking, lock, an offline restart, a read-only launch and a reply that straddled a lock or account change. Invalidate outstanding polls and require an observation from the current foreground visit. Saved sessions remain intact.
- A live JS timer during the short window for a background save started an unrelated account import. The five-second timer reproduced one import before the simulated refresh was granted. Skip automatic ticks and delay cover maintenance while backgrounded. The explicit refresh still imports exactly once, without continuous polling.
- Return after 48 hours with the same game open shows a fresh observation and no fabricated 48-hour session.

Focused local checks passed on Node 26. The account and presence group had 99 passing tests. The phone bundle had 42 passing lifecycle tests including the ten initial failures. The latter run the packaged JavaScript with the native bridge simulated in Node. That suite lives in vestigo-ios under engine/test/device-lifecycle.test.mjs. iOS still controls if and when refresh time is granted.

## Manual checks and real library shapes

Four phone-bundle tests failed when the only change was choosing Manual only. They detected a live poll after returning and a scheduled check after a game ended. Account and default schedules now both suppress automatic account checks on iPhone, including optional background refresh, live polling and maintenance triggered on startup. Sync now remains available. The Accounts header describes the actual combination of active schedules. The 47 lifecycle tests passed including a reproducible sequence of 12 absences, a final restart and the four manual cases.

The wider suite caught the two listing regressions described in DEVICE-RELINK.md. This revision includes the corrected release evidence from the parent PR.

## Shutdown versus optional downloads

The [first combined run](https://github.com/cmgfender/playtracker/actions/runs/49698866164) reported the two inherited listing failures and 11 Steam failures. A new guard mistook the test harness's suppression of optional enrichment for a service shutdown. The live request is now invalidated by an actual stop, lock or account change. A suppression of optional downloads leaves live checks running. Added both in-flight outcomes. All 103 targeted tests passed after the change.
