# Working on Vestigo (playtracker)

Vestigo is a self-hosted playtime tracker: plain Node 22, built-in SQLite, no dependencies, no build step.
The same `src/` also runs on the iPhone and Apple TV (bundled for JavaScriptCore by the private
`vestigo-ios` repo, which pins this repo as its `server` submodule). So the engine has to be right
everywhere: correctness comes before new UI.

## Tests

- `npm test` runs everything (`test/*.test.js`, `test/suite/*.test.js`): about 2,100 tests, ~8 minutes with
  Chromium. The browser UI tests (`test/suite/ui-e2e*.test.js`) need Playwright and Chromium and are
  skipped without them; CI fails if they were skipped.
- While fixing, re-run only the failing files (`node --test test/foo.test.js`). Run the full suite before
  a merge.
- The iPhone engine: CI job `ios-engine` builds vestigo-ios `engine/` against this checkout and runs its
  tests (needs the `VESTIGO_IOS_READ` secret). By hand: in a vestigo-ios checkout,
  `cd engine && npm ci && VESTIGO_SERVER=/path/to/playtracker npm test`.
- The Apple TV reads `/api/v1/showcase` and game pages: `test/tv-contract.test.js` holds that contract.
- Speed: `node scripts/bench-api.js` against a demo server (`npm run demo`).

## Rules that bite

- **Migrations** (`src/db.js` `MIGRATIONS`): append only. A shipped migration never changes or moves.
  `test/migrations-order.test.js` fingerprints each one: add the line it prints for a new one. If that
  file conflicts in a merge, someone else took your number: renumber yours.
- **Caches:** answers are memoized and dropped when the database changes (`total_changes()`). Writes that
  must not drop them (bookkeeping like "checked at") go through `unmemoized()`.
- **One "games played" rule:** `playedGameIds` in `src/services/stats.js`. Don't count games played
  another way on a new page. Memo key `played-games` belongs to `insights.js`.
- **Fixes are undoable:** a correction goes through the fix journal (`src/services/changes.js`) with a
  `dry_run` preview, and shows in Recent fixes.
- **Never edit a user's data** to make a test pass or check something: work on the demo library.

## UI tests gotchas

- The game page on a phone has a height budget in `test/suite/ui-e2e.test.js` (about 4,700 px): new cards
  there must be small.
- Playwright full-page screenshots show `content-visibility` rows blank and drop `pointer: coarse`: check
  with viewport screenshots and measure tap targets first.
- The demo server caches static files: restart it after CSS edits.
- In the iPhone app the page runs with `html.in-app` and `window.vestigoApp`: fake both with an init
  script to test in-app layout.

## Pull requests

- One topic per PR. Before a merge: CI green (tests + `ios-engine`), the full suite run, and before and after
  screenshots for UI changes.
- A merge to `main` is deployable only once CI on `main` passes and the Docker image is published
  (`ghcr.io/cmgfender/playtracker` and `ghcr.io/cmgfender/vestigo`, about 10 minutes).
- After an engine or UI merge, vestigo-ios bumps its `server` submodule so the phone matches the server.
- Releases: tag `vX.Y.Z` on `main` to publish versioned images (`:X.Y.Z`, `:X.Y`) beside `:latest`.
