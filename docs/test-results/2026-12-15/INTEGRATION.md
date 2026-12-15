# Vestigo integration review, December 15

The two integration PRs are [server #184](https://github.com/cmgfender/playtracker/pull/184) and [Apple apps #78](https://github.com/cmgfender/vestigo-ios/pull/78). Each preserves the original PR commits. Before merging, the integration branches included all 19 server heads and all 13 Apple app heads.

## Issues found while combining the branches

| Finding | Resolution |
| --- | --- |
| A saved Favorites list could be absent after an edit and an immediate offline restart. The worker could return the GET while it was still copying the response. An edit could invalidate the uncommitted copy. | Before applying an edit to cached data, give already received game responses up to one second to finish saving. The UI still receives the live GET immediately. Retain the generation and library checks and synchronize both play flags. |
| The iPhone Favorites shortcut lost its feedback import while resolving the Library changes. | Restore the shared haptic function so selecting the star reaches the filter update. |
| The two branches used separate played flags and different evidence for a game without recorded minutes. | Derive list, detail, lifetime and suggestion fields from the shared history rules. Retain manual systems and ignore evidence from excluded copies. |
| Import matching could either miss a corrected date window or combine two same-title releases. | Check the actual saved play window, use file-local release groups and compare copy details. Preserve the original tracking boundary on transfer. |
| Two features registered GET /api/v1/librarian. | Keep the existing review endpoint. Give Checkup a dedicated endpoint, a home in Librarian and links to individual games. Older /tidy links remain valid. |
| The history test tried to select an option hidden by the new year chips. | Open More choices before leaving a game out of charts. |

## Combined browser run

The [first combined run](https://github.com/cmgfender/playtracker/actions/runs/49634197573) passed 2,682 tests with two failures and one skip. The Favorites button timeout coincided with the missing haptic import reported by lint. The totals test picked up the new error message from the Library status element. It now exercises the successful response and still checks all three exact strings for minutes, mixed hours and decimal hours.

## Runtime

The dependency PR targeted Node 25, which is [end of life](https://nodejs.org/en/about/previous-releases). Use Node 26 LTS in the Docker image, server suite, lint and server-side engine check. CI checks the test runtime against the Dockerfile before running the suite.

## Local evidence

- The targeted server run passed 389 of 389 tests, including history, played counts, imports, playthroughs, Checkup and Library.
- The isolated service worker regression reproduced a 503 with a delayed cache copy. All 25 browser-cache tests passed after the ordering fix.
- 665 JavaScript files parsed and the public modules linked during integration.
- Full browser, lint, embedded-engine and container results are recorded by GitHub Actions against the specific revisions. Local tests used disposable data.
