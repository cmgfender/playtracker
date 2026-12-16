# Missed first scheduled import

December 15, 2026. A repeat native iPhone engine test reopened the local library with Steam enabled. The first background refresh returned zero minutes instead of 90. A later foreground call caught up.

A new account without a previous sync is due immediately. The scheduler compared the time at the beginning of the tick to a later clock reading taken after loading the account. If a millisecond elapsed, the import was postponed. Every first import in a busy tick could be postponed in this way.

Use one clock reading for scheduling and comparison throughout the tick. Existing manual-only, pause, quota and retry checks stay in effect. This does not grant an app any additional iOS background time.

- All six regressions failed before the change and passed after. Three new accounts per test, using both server and on-device scheduling and a clock that advances 1, 37 or 1,300 ms between reads.
- 121 account, sync, retry and presence tests passed. The packaged engine passed 109 checks. The updated native engine passed 20 XCTest cases on macOS, including the preview counter checks.
- Repeated both the scheduled cold-start and paused-account tests 30 times each with a synthetic Steam provider. All 60 passed. No retries inside the tests and no extra sleep.
- Reproduce with `node --test --test-name-pattern="First scheduled import" test/account-lifecycle.test.js`.
