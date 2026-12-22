# Playtime, import choices and sync recovery

December 21, 2026 · Local changes against Vestigo server 1.0.12 at `af06d81` · Node 26.15.1

These changes have not shipped. Tests used synthetic libraries with external network access disabled. The results establish reproducible failure modes. They do not show that any particular live library was affected.

## What broke and how it changed

| User action | Reproduced problem | Local fix |
| --- | --- | --- |
| Save a correction while a provider counter is falling or recovering | The edit could count again as play, hide new play or start a false reset. | Keep the provider reading, reset offset and signed correction separate. Save the original reading and apply the correction once. Recheck ambiguous reset records from older versions. |
| Let an Xbox game sit through zero replies | A positive saved total could prevent a retry. Several zeroes and a partial return of old hours could look like fresh play. | Schedule bounded retries through both request paths. Keep the old total through staged recovery without a newer launch. Recognize older zero resets on upgrade and preserve real subsequent play. |
| Sync a batch with a malformed or conflicting Xbox statistic | A bad reading could count as time or zero. | Retry the affected game individually. Preserve good results from neighboring games and the last confirmed reading if the retry fails. |
| Sync a missing Steam or PlayStation duration, a partial Switch total or a metadata-only report | Unknown readings could confirm a false drop or shorten the window for a delayed credit. | Treat incomplete measurements as unknown. Validate custom numeric fields and keep the previous successful check available. |
| Receive an Xbox credit after correcting hours | A 90-minute session could move to another day. | Find the previous credit using the original provider snapshot and the current run of its counter. |
| Import TrueAchievements after editing hours | Corrections could distort the import and its preview. An uncertain match could raise hours. | Raise hours only on a confident match. Compare unedited counters across Xbox copies and report the actual change in counted minutes. |
| Import an updated file while an overlap is open | With a Switch account at 556 minutes, a second file at 3,416 was rounded down to the first file's 3,350. Older files could replace the figures shown in the question. | Compare rounding with the account. Add only the excess above time already counted. Retain the higher file and update the account figure as it catches up. |
| Choose “keep the most” and sync or import again | A larger file could still lose 66 minutes. Repeated lower reports could turn file history into extra play. | Preserve the accepted file total until the account exceeds it, including after a larger import. Honor choices to keep the account or count two copies separately. |
| Submit an old “Same play?” answer | Retrying “two different plays” turned 70 hours into 120. Another device could replace a saved answer. | Reject an already answered question with a refresh message. Undo reopens the decision. |
| Resolve a manually entered playthrough | A stale answer removed 40 hours. The server also accepted a PS2 play against PSN even though that match was hidden, reducing 55 hours to 20. | Check the exact pair against the list of open questions inside the write. Require an eligible platform, active entries and remaining hours. |
| Import after correcting hours, or link the account after editing the file | A repeat could reverse a 10-hour reduction. A larger file could swallow a 10-hour increase. Linking could lose the correction or prompt about identical source totals. | Compare original figures, carry the edit onto the linked entry and keep it with the right copy if the user separates them. Preserve recorded sessions. |

## Evidence

- The same 60 focused cases ran against both source trees. Stock 1.0.12 failed 57 and passed three. The patch passed all 60. These cases deliberately target faults and include repeated variants.
- A clean application of the code patch passed 2,496 checks across 76 test files, with zero failures or skips. A separate selection passed 498 checks with one browser test skipped. The focused cases overlap the combined run.
- All 72 combinations of four account providers, two link orders, three decisions and three hour adjustments passed. Each reopened the database, retried a stale answer, imported the file again and checked later play.
- All 192 counter and retry checks passed. All 24 upgrade and recovery checks passed, plus 12 forced interruptions during save and backup. Upgrades from each of 1.0.9 through 1.0.12 completed 177 queued Xbox titles in two passes. Each finished with 1,005 titles, 657,832 minutes after new play and all 47 personal records intact. Three relinks retained 261 copies and 66 notes in both server and shared phone engine runs.
- All 80 status histories of 110 steps and 12 timing tests passed. Static analysis and type checks passed.
- All six accounting rules held through 21,000 actions in 150 fresh histories, including the original failure at step 124 of seed 7. The histories included four accounts, repeated file loads, date changes, previews, Undo and restarts.
- The history test now applies the rounding decision when a file meets an account. Recalculating that decision after subsequent play made the old test expect an accepted total to shrink. It still checks six rules after every step. Fixed examples cover the 66-minute loss, repeated imports, catch-up and explicit choices independently.

## Reproduction on Node 26

Run from the server repository root with local test sockets available.

```sh
node --test test/counter-recovery.test.js test/xbox-replies.test.js \
  test/suite/{xbox-corrections,psn-custom,same-play,playthroughs}.test.js
PROP_SEED=7 PROP_STEPS=140 node --test test/suite/history-rules-property.test.js
PROP_SEEDS=150 PROP_STEPS=140 node --test test/suite/history-rules-property.test.js
STATUS_SEEDS=80 STATUS_STEPS=110 WILD_N=6 node --test test/suite/{status-switch-fuzz,timing-wild}.test.js
```

## Boundaries

This run passed requests to the application handlers in memory because the local environment restricted listening sockets. Live provider behavior, real transport, signed apps and physical devices remain unverified by these runs. Chromium could not start on retry because macOS denied its process registration. Direct checks of the response policy and inline startup script passed on all 12 page paths. Browser execution remains unverified.

The patch avoids automatic rewrites of uncertain historical sessions. If Xbox permanently resets to zero without reporting any new launch, the old total may stay in place until the provider gives stronger evidence. Preserve backups before reviewing suspected historical discrepancies.
