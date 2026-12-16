# Account changes and sign-in recovery

December 16, 2026 · synthetic accounts only · follows #202

## What failed and what changed

* Clearing a required field could erase a working sign-in. Pasting into a masked value could report success while ignoring the new text. The account editor now leaves saved secret fields empty with an explicit explanation. A blank field in the editor keeps the saved value. Reject an explicit empty replacement or an edited mask on the API. An exact existing mask from an older client still works. Reject masks when linking a new account.
* Nintendo could keep using an older token instead of the newly pasted sign-in link. Switching methods now replaces the earlier method and discards cached sign-in state. Reject two new methods submitted together. Keep cached state for an unchanged sign-in.
* A stale sheet could overwrite another edit. Unlinking could delete more hours than the confirmation described. The editor, Pause, Resume, Undo and unlink now check the account version. Unlink also checks the displayed game count and minutes. Ordinary syncs still permit a rename. A changed sign-in invalidates an open editor even if the visible endings match. Account stamps expire when the app service is recreated. Older API clients omitting the checks retain existing behavior.
* Losing the reply to Connect, Save or Unlink could invite a second attempt. Require a receipt. On an unknown result offer Check Accounts instead of repeating the write. Keep a stale editor from issuing another change until the account list is reloaded. Unlink now explicitly warns that session notes leave with the sessions. Game notes and separately logged play stay.

## Verification

Before the fixes 15 of 24 sign-in cases failed. The 26 account version checks also failed, including five controls for ordinary syncs which lacked a version. All 50 passed in the corrected set of 636 checks. A separate run of the packaged engine passed 117 tests and the native macOS engine passed 20. The Mac would not allow six checks to open local listeners. The Linux suite includes these and 14 new phone-size browser journeys covering both presentations.

```sh
node --test --test-concurrency=2 test/history-placement.test.js test/session-corrections.test.js test/presence-rejoin.test.js test/long-gaps-nintendo.test.js test/account-lifecycle.test.js test/library-corrections.test.js test/librarian-releases.test.js test/combined-play.test.js
node --test test/suite/ui-e2e-account-lifecycle.test.js
```

The independent interrupted-history recheck on #202 passed all 1,200 scenarios. Run test/stress-history.test.js with STRESS_TZ=America/New_York and STRESS_SEEDS set to consecutive five-seed groups from 1801 through 2000. Each seed covers three platforms with and without presence. The earlier once-daily Steam timing limitation remains separate from this suite.

## Renaming a downloaded library before the sign-in arrives

A name-only API request worked, but replaying the full form caused Steam, PlayStation and Xbox to lose the pending sign-in. Nintendo was unaffected. The editor filled previously unset fields with default choices. The separate Keychain copy then no longer matched the downloaded settings. Keep the existing binding check. Compare with the form as opened, and send only the fields the person changed. A connection test and a new account still use the full form.

All 16 local engine checks with a synthetic delayed Keychain return passed using the corrected form logic. The four actions were rename, pause, replace the sign-in, and remove then reconnect. Eight browser cases assert the actual PATCH body and the unchanged settings for the four platforms on both layouts. The iPhone harness uses a separate generated copy and no real Keychain.
