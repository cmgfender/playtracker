# Tests by subject

`npm test` runs everything (`test/*.test.js` and `test/suite/*.test.js`); one file runs with
`node --test test/<file>`. The browser tests (`suite/ui-*`) need Playwright and Chromium and skip
without them (CI installs both and fails if they skipped).

**Where a new test goes:** in the file for its subject below, not in a file named after the scan or
thread that found it. A bug found by a scan is a test in its subject's file whose name says what
must hold. The few files still named after a scan (`scan3-fixes`, `scan5-fixes`, `real-data-scan`,
`core-fixes`) hold mixed subjects; when you change one of their tests, move it to its subject's file.

| Subject | Files |
| --- | --- |
| Sync engine (reports, deltas, sessions) | `sync`, `tracking-edge`, `sync-failures`, `simulation`, `longrun`, `robustness`, `fuzz-ops`, `clock-step`, `sync-worst-cases`, `suite/adversarial-sync`, `suite/sync-gaps`, `suite/sync-keeps-cache` |
| Platforms | `providers`, `provider-readings`, `nintendo`, `xbox-stat-outage`, `suite/steam-sync`, `suite/xbox-sync`, `suite/xbox-guessed-play`, `suite/psn-custom` |
| Presence (live sessions) | `presence-echo`, `presence-rejoin` |
| History dating (play before tracking) | `history`, `history-context`, `history-evidence`, `history-fixes`, `history-invariants`, `history-kinds`, `history-placement`, `stress-history`, `assumed-hours`, `old-games`, `played-without-time`, `curve-spans`, `suite/history`, `suite/history-rules-property`, `suite/adversarial-history` |
| Copies, merges, duplicates | `merge`, `double-count`, `duplicate-precision`, `import-copy`, `same-play-offset`, `enrich-reused-id`, `title-rules`, `suite/same-play`, `suite/playthroughs` |
| Import and export | `import-platform-spelling`, `gametrack`, `yamtrack`, `ryotexport`, `trueachievements`, `suite/import-export` |
| Fixes and Undo | `suite/fixes` |
| Library, statuses | `games-played-count`, `suite/library`, `suite/status-dates`, `suite/status-suggest` |
| Stats, Insights, Year in review | `stats-compare`, `stats-insights`, `insights-edge`, `insights-new`, `insights-patterns`, `streak-days`, `brief`, `facts-edge`, `facts-forecast`, `speed-facts`, `game-story`, `suite/sessions-stats` |
| Achievements and trophies | `achievements`, `trophy-case`, `milestones`, `suite/achievements-overview` |
| Series, franchises, Legends | `series`, `franchises`, `franchise-parts`, `legends`, `legends-consoles` |
| Suggestions, typed plays | `suggest`, `suggest-words`, `playtext`, `suite/playtext-api` |
| IGDB, covers | `igdb`, `sized-images` |
| API, auth, security | `api`, `api-edge`, `api-hardening`, `host-check`, `review-hardening`, `impossible-values`, `suite/auth-security` |
| Database, backups, settings, logs | `db-downgrade`, `backup-digest`, `logs`, `suite/server-db`, `suite/settings-system` |
| Speed and caching | `perf`, `server-perf`, `scale`, `prepare`, `kept-answers` |
| iPhone engine, Apple TV | `embedded`, `tv`, `tv-contract`, `mdns` |
| Browser UI | `suite/ui-e2e*`, `suite/ui-csp` |
| Mixed (scan rounds, to be moved) | `scan3-fixes`, `scan5-fixes`, `real-data-scan`, `core-fixes` |

Lint and types: `npm run lint` (ESLint recommended rules) and `npm run typecheck` (TypeScript over
files marked `// @ts-check`) need `npm install --no-save eslint@9 @eslint/js@9 globals@17 typescript@5 @types/node@22`.
