# Time zone warnings on different hosts

December 24, 2026 · builds on #538 at 277153e

On this Mac, setting TZ to XYZ-5:30 kept the host clock in America/New_York. The warning was missing because the check assumed a failed setting would use UTC. A plain misspelling such as America/NewYork did use UTC. The startup check also failed with structured logs because quotes are escaped there.

Compare a fixed offset with the clock actually observed. Both the startup warning and the System page now name the effective time zone. No change to history, clocks or scheduling. The test reads normal and structured logs separately and checks one warning in each mode.

- 5 checks passed on Node 23.9 and on 24.24, including UTC, non-UTC and correctly applied offsets.
- 4 mobile-width System page checks passed for XYZ-5:30, America/NewYork, America/New_York and Asia/Kolkata.
- Startup used a local child process and an in-memory request over an IPC pipe. No TCP listener, production host or container was changed.
