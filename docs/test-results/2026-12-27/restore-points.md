# Restore points on slow connections

A backup or comparison could finish while the sheet was sliding away. Its elements were still connected during that interval, so a late success could reopen the list or show the restore confirmation. An expired or replaced copy could also bring the list back. Other actions looked enabled while their taps were ignored.

The sheet now records dismissal immediately. Save and all Preview actions share a busy state, and Close remains available. A failed request on an open sheet makes the controls available again. The server still validates the selected backup and requires a separate restore confirmation.

## Checks on December 27

- On Node 26.15.1, exercised the actual Restore Points handler with delayed responses and synthetic sheets. Tested Save and Preview while open, dismissed but attached, and detached. Each received success, missing copy, stale copy and server error responses. The old handler opened a second sheet in four of the closing cases. The updated handler passed all 24 cases, including the controls and second-tap checks.
- Syntax checks passed for the page and browser suite.
- The local process could not listen on 127.0.0.1. The server and iPhone layout browser runs are part of the pull request checks. They hold the first comparison, close while waiting and then complete a fresh restore. The phone scenario waits for the motion of the actual sheet.
- The [original timeout](https://github.com/cmgfender/playtracker/actions/runs/52165243551/job/161307286068) showed the saved copy and no failed requests. It did not capture the input target, so it cannot by itself establish the cause.
