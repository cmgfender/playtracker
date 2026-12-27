# Conflicting capture times · December 27, 2026

When two games shared the nearest capture time, the order of the directory listing could decide which game was suggested for another capture. With a matching neighbor on the other side this could also assign a game. This was reproduced in a synthetic folder using the matcher from f6a24bf4.

The matcher now treats the disputed time as a boundary. It keeps independent evidence and does not use that group to assign or suggest a game. Matching neighbors that agree on the game still count. A conflict more than two hours away does not block a nearby suggestion.

Before the fix the new test returned “maybe 2” for an ambiguous capture. Afterward all 53 checks passed with zero skips on Node 26.15.1 using `node --test --test-concurrency=1 test/*captur*.test.js`. The tests use temporary data. No existing assignments were audited or rewritten.
