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
