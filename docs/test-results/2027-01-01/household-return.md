# A household screen after a handover

January 1, 2027. Local checks used synthetic households.

A transfer of ownership changes two roles while the browser's device ID stays the same. The old page could still offer the former owner's controls after the next status check. The server checks the current role when handling management requests. The fault reproduced here was stale controls on the screen.

The page now checks sign-in status, member ID and role together with the device ID before uncovering a returning library. A change discards the old page and reloads the current household without locking the device or replaying a password. A reply from an earlier visit cannot uncover a newer visit.

Four new cases failed before the change. All eight return and unlock cases passed afterward. The wider run passed 296 household, account and phone checks with no skips on Node 26.15.1. HTTP requests stayed in memory. The page tests use the real household module with simulated browser events and delayed responses. They do not exercise a physical device.

Run the page cases with `node --test test/household-return.test.js`.
