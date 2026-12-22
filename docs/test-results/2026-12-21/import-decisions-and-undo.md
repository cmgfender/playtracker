# Reconnecting accounts, restoring hours and undoing edits

December 21, 2026 · Local follow-up to the [review and browser checks](server-review-and-browser.md) on Vestigo 1.0.12 · Node 26.15.1

## Problems reproduced and changes made

| What the user did | What happened | Local fix |
| --- | --- | --- |
| Chose “Two different plays” for a 50-hour file and a 20-hour account, then disconnected and reconnected the account | A later match absorbed the file copy. The 70-hour total fell to 50. A second account or another title with the same name could do this too. | Record the decision on the file copy itself and exclude it from automatic account matching. Ordinary imports still join their accounts. |
| Transferred that choice using CSV or JSON, including a library with only the file copy left | Import order could erase the distinction. | Carry the choice through both formats and respect it when looking for synced and manually logged matches. |
| Reopened an older library or restored a saved database | The older account held the decision. Unlinking could remove it, and a restore leaves the old Undo list behind. | While evidence exists, check the original answer, the new row in its saved change, ID, first-seen time, platform and import key. Retain the decision on that exact surviving copy. Ignore malformed or incomplete history and unrelated rows. Preserve Undo and Redo across the upgrade. |
| Imported an export of a corrected game | A 50-hour game corrected to 60 came back as 70. A downward edit could open a false overlap question. Restoring into an empty library could lose the correction at the next sync. | Export the original reading alongside a corrected total. Compare like readings, preserve the adjustment on new copies and apply it once. Older exports with just the displayed value are recognized on an exact replay. Raw spreadsheets still supply raw readings. |
| Imported a correction where the game already existed | The file’s edit could be silently lost. The preview could promise unchanged account totals when the file actually raised them. | Display the difference, preserve local hours and offer a separate Librarian review for compatible copies. Check the game, copy, original minutes and preview version. A stale review leads to the current game. Explain which edits no longer fit. Report account increases. |
| Imported an older export after 20 more hours on the same account | The smaller account snapshot could look like another play. | Recognize older readings of the named account on the same platform. Keep independent spreadsheets eligible for review. |
| Edited an imported session, linked its account, then undid the old edit | A 516-minute game could show only 361 minutes of sessions. Restoring the longer session could instead raise it to 671. Splitting the game also left Redo without the new copy. | Include the current owner of the session in the change record. Rebalance dated play against the account’s remaining history, then rebuild estimates. Reject a change that would exceed the available total. |
| Moved or deleted sessions, linked the account and imported the original file again | The old session and note could return. Editing or deleting an imported session after linking could change the account total. | Carry the session edit history into the linked copy, consult it during later imports, and preserve it for new edits. Shortening or deleting a linked recording returns minutes to history. Lengthening uses only available history. Bulk changes rebuild each affected copy once. Update the editor and both delete confirmations. |
| Undid a deletion after rebuilding estimates | An estimate could reuse the recording’s ID. Undo succeeded without restoring the session. The first fix restored the session but Redo missed it. | Reclaim only a generated estimate on the same verified copy. Compare real recordings independently of estimates on both sides of the Undo journal. Check that the restored duration, date and note survive and that unrelated records stay intact. |
| Shut down with a provider reply in flight or changed credentials before a cover retry | A late task could write after the service stopped, attempt to read a closed database or start another request under replacement credentials. A passing unlink test logged a closed-database error. | Retire outstanding work on shutdown. Check service state before any further account access. Scheduled cover retries also check the original account. The unrelated unlink test now supplies a local provider stub. A pause alone still permits normal activity. |

## Test findings

- The first legacy lookup took 14.8 seconds against 10,001 file copies and 200 saved changes. The final lookup starts with recorded decisions and uses the entry primary key. It took about 3 ms on the same synthetic fixture. A second pass wrote nothing. A malformed journal initially blocked startup. The recovery now rejects unusable records without trying to parse them as rows.
- A simulated Settings control initially omitted the existing Retry button. With that control included, the test showed that repeating a stale request could never succeed. The recovery path now opens the current game. The Settings tests use real listeners with simulated controls and have no rendering engine.
- Two new test assertions expected no questions after deleting a 90-minute session before linking. The corrected file really has 510 minutes and the account has 600. The tests now require the exact existing question to survive a replay, with the deleted recording still absent.
- The first 96 regression checks failed 84 cases on clean 1.0.12 and passed all 96 locally. These failures cover variations of the findings above. They do not represent 84 distinct bugs.
- Random library 180 failed on unmodified 1.0.12 at operation 177. The corrected code passed 400 operations for that seed. A repeat of 45 libraries with 260 operations each passed, followed by 36 more with 280 operations each. Those two runs covered 21,780 operations across successive fixes.

## Verification and limits

The local patch uses disposable databases and synthetic provider reports. No production sync, deployment, external write, real user data, or device run was involved. The embedded engine configuration exercises shared code. Actual iPhone behavior remains outside this result.

The combined focused run on a clean patched archive passed 824 checks with zero failures or skips. It includes 111 permanent import and preview checks, 329 transfer and upgrade checks, 160 naming and duration boundary cases, 184 session cases and 40 simulated Settings flows. Lint and type checks passed. Additional groups overlap. The clean run was interrupted during system overload after a history scaling assertion failed. The same performance case passed in about four seconds during the sequential rerun. No threshold was changed. That run passed all 2,507 checks with zero skips, including the final Undo collision fix. Its log exposed the shutdown problem above. All ten new shutdown cases reproduced on that revision. After the shutdown fix, all 154 account lifecycle tests passed without the closed-database error. The final sequential verification passed 568 sync and account tests, including those 154, and repeated all 824 focused tests with zero skips. The complete 2,507-test group predates only the shutdown change and its new tests.

The actual Chromium run remains unverified. This session denied the test server permission to listen on 127.0.0.1. An earlier browser launch with an in-memory fixture also failed at macOS process registration. No skipped or blocked browser test is counted as a pass.

Recovery relies on a surviving copy and exact evidence. If the old Undo record has expired, or an older version already absorbed a copy, the patch cannot reconstruct an independent play by title alone. No prior totals were guessed or rewritten on a live server.

## Focused reproduction

```sh
node --test --test-concurrency=1 test/suite/import-decisions.test.js test/import-preview.test.js test/account-lifecycle.test.js
FUZZ_SEED=180 FUZZ_STEPS=400 node --test test/fuzz-ops.test.js
node --test --test-concurrency=1 test/suite/{ui-csp,ui-e2e-first-import,ui-e2e-fix-preview}.test.js
```
