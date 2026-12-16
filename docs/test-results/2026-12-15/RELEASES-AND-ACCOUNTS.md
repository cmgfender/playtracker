# Release and account regression log • December 15, 2026

This is a draft. The previous native results predate this pass. These checks use temporary databases, fake providers and synthetic play records. No live account or library was modified.

## Failures reproduced and changes

- Adding GoldenEye 007 on N64 after Xbox relabeled the Xbox copy and its 66 minutes. God of War on PS4 replaced the PS2 label. Manually added games and typed lists now resolve the named hardware, reuse the right game for a replay, and keep a separate copy on a different system. A batch captures existing games before it changes them so Undo has the earlier values.
- With N64 first, a later account import added its time to the N64 game. The total was correct. Per-game checks failed on all four simulated services. Account matching now checks the existing manual copy’s system before grouping by title. Tests check both games while linked and check the remaining game after removal.
- The Add a Game history form accepted Melee from January 2001. Session creation and editing accepted GoldenEye before August 1997. The same date checks now run on the ordinary add route, on session creation and after recalculating the start when duration changes. Exact launch day remains valid.
- A single unidentified Demon’s Souls was presented as both PS3 and PS5. Uncertain matches now show the existing title and a way to inspect it. A separate copy requires an explicit choice, rechecked against the current library at save time.
- Searching for partial names, common abbreviations, a console and a title, or a different word order missed results. Both finders now separate search from saved identity. Picking a game by name opens that title. Changing the system keeps the search and clears the old year filter.
- IGDB records with the same title on one system collapsed into a single result. Discovery, selection and saving now keep the game IDs distinct and recheck the year. The game form clears a stale match and its supplied cover if the title changes.
- A delayed DELETE removed the replacement account after its ID was reused. New accounts reserve a fresh ID, persisted across launches. A stale report cannot land in the new account either. The confirmation explains what cannot be recovered by reconnecting.
- Steam allowed an existing profile with a different API key or URL spelling. Account creation and editing compare normalized profile names or IDs independently of the key. A key can still be updated on its own account.

## Scope and reproducibility

Run with Node 26 from this repository.

```sh
node --test --test-concurrency=1 test/account-lifecycle.test.js test/librarian-releases.test.js test/classics.test.js test/sync.test.js
node --test test/suite/ui-e2e-librarian-journeys.test.js
```

The second command needs Playwright and Chromium. The browser harness exercises the server and the iOS runtime mode. This does not exercise native WKWebView, real provider authorization or a physical phone.

The initial four regressions failed before the fixes. The offline matrix covers all 299 built-in games on 32 systems, all same-title system pairs in both directions via three paths, partial searches, precision, undated wins, exact minutes and Undo. Account tests include three unlink and reconnect cycles for each of five account types with and without personal data, stale actions, import retries, overlap with an in-flight sync, a manual classic and a subsequent account import.

See the PR checks for the complete browser and server run. An earlier TestFlight build does not contain this work.

## Additional checks after the first draft

- A platform correction moved 2005 PS2 hours onto PS4 while leaving PS2 release metadata. Corrections now validate the destination and the saved dates together. An undated correction updates the release evidence. Undo restores the old copy.
- A typed PS5 Demon’s Souls allowed a 2010 session because the session editor only checked titles with an exact day. Entries and session dates now share the full offline catalog. A known year blocks earlier years without inventing a day.
- Add a Game now keeps a launch-year choice as a year, shows the known portion of the year and avoids guessing a play date from an IGDB result. The form freezes the selection during save and reports a failed metadata link.
- The Pacific/Kiritimati run exposed a skipped calendar date. Month lengths now use UTC calendar arithmetic. The test looks back a real day instead of manufacturing a local date that never occurred.
- Running duplicate detection as the first module exposed an initialization cycle during this change. The catalog now builds its lookup tables on demand. Undo tests compare actual stored data while allowing regenerated inference timestamps to change.
- The Clock regression checks both the original API’s deliberately grouped dated history and the form’s separate system choice. Undo must put back the PC status and preserve its hours in both cases.

Local Node 26 ran 225 checks successfully in America/Los_Angeles including 47 account lifecycle checks and 71 release tests. The separate Pacific/Kiritimati pass covered 113 checks after fixing the initialization order. The added scenarios include two players reporting the same external game ID, failed requests after removal, sign-in changes, the last account deleted after an upgrade and a reconnect after restart. No actual provider credentials or user data were used.

## Integration pass

The first full run exposed 16 failures. The correction preserves deliberate grouping for legacy dated plays and regular imports. Cross-system protection applies to remembered copies, explicitly chosen hardware and identified releases. The ordinary shelf no longer shows a copy with no known hardware as an exact system match. Direct search still offers a review. The Steam fixtures now use different profile IDs for different players. A timer that woke just before its deadline could drop a queued provider request. The queue now waits out the remaining interval.

The expanded release suite passed 370 checks in UTC, including each built-in game. The local app bundle passed 54 engine checks. An additional 99 server checks ran through an in-process request adapter because this Mac blocks listening sockets. See the draft checks for the real HTTP and browser results. The long-running scenario log is separate.
