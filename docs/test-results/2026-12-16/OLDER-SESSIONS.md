# Keeping personal session history through repairs

December 16, 2026 · synthetic libraries

The follow-up to #201 checks older reports where the automatic repair runs after an edit.

| Symptom | Fix and regression test |
| --- | --- |
| The Steam sync moved an earlier session to its proper day, replacing the note with a maintenance message. | Preserve the note while moving the time. The original 60 minutes, later 240 minutes and note all survive. |
| On first sync after an upgrade, Xbox could join two annotated sessions. A note on the second one disappeared. | Keep distinct sessions when either has a note. Test both positions and continue to merge ordinary fragments. |
| Older libraries could already have personal notes on rows due for review. Confirming the days rewrote those rows. | Exclude existing annotations from the day review. For old copies without an authorship flag, treat only the two exact stock messages for estimated days and empty notes as replaceable. |
| Nintendo supplied daily minutes for two hours out of four. Vestigo asked the player to distribute all four hours and could move the known days. | Keep reported days apart from undated estimates during sync. Correct the other two hours, then check all four days. Also check that a fully dated week never appears in the review queue. |

Seven assertions failed before the changes, including both placements of the Xbox note, three variations of older annotations and the Steam and Nintendo checks. All 574 targeted tests passed with no skips on Node 26.15.0, including the additional fully dated Nintendo case.

```sh
node --test --test-concurrency=2 test/history-placement.test.js test/session-corrections.test.js test/presence-rejoin.test.js test/long-gaps-nintendo.test.js test/account-lifecycle.test.js test/library-corrections.test.js test/librarian-releases.test.js test/combined-play.test.js
```

A time already discarded by an earlier version cannot be recovered from an aggregate counter. The changes preserve what the library still has. See [session edit checks](SESSION-EDITS.md).

## Stopping at midnight

During the next 600 synthetic replays, eight cases failed across four histories. A final poll used a half-interval estimate even when the credited minutes and the platform’s last timestamp put the stop earlier. This could add another calendar day. Xbox also had the reverse problem after a missed sync. A closed span without a previous session ID could stop too early and lose its final day.

Use the timestamp only for a single consistent span within the polling window. Keep real observations. Allow a short, corroborated Xbox extension on the first credit too, checking both presence and sessions for other games first. The new tests include nine closing times on Steam, PlayStation and Xbox and three controls for the missed Xbox credit and overlapping play.

The four histories (1909, 1911, 1939, 1964) now pass all 24 combinations, including runs with live polling turned off. The targeted command above now passes 586 checks with no skips. Reproduce the 24 cases with the following command.

```sh
STRESS_TZ=America/New_York STRESS_SEEDS=1909,1911,1939,1964 node --test test/stress-history.test.js
```

These checks exercise interrupted polling. A once-daily counter without live observations sometimes cannot distinguish two different histories. Keep those days marked as estimates.
