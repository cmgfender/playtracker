# Insights keyboard selection

The [server check on c8733d5](https://github.com/cmgfender/playtracker/actions/runs/52327402256/job/161837359054) read the correct Tuesday hour and then found no visible tooltip. The log does not say which event hid it.

Two sequences reproduced the loss of selection locally. Changing the platform grouping discarded the offscreen punchcard's filter key. Returning to it then replaced the chart. Also, a stationary mouse over a gap could hide the tip or show another hour after a scroll. The fix keeps matching sections, ignores stale requests and lets an actual pointer movement or press take over from the keyboard.

Separately, Enter could open an old session range after Escape, blur or a switch to the mouse. Clearing the keyboard selection removes that link and its announcement. Resizing restores the active mark on the new drawing.

On Node 26.15.1, isolated event and filter checks exercised row navigation, stationary and moving pointers, Escape, blur, Enter, first and second taps, grouping and range changes. Six checks failed before the change. All ten passed afterward. The original browser assertion stays in place with added focus, tooltip and link checks in the server suite. See the pull request checks for Chromium results.

## Subscription editor follow-up

The [browser run](https://github.com/cmgfender/playtracker/actions/runs/52333032327/job/161856697528) passed both chart checks. Its one failure was a subscription read returning the original 9 instead of 11.95. A quiet page before the click let the test read prices before the request started. With a delayed request event and a disposable database, the first read was 9 in both runtimes and the committed price was 11.95. Waiting for the matching ownership response and the result on screen gave 11.95 on the first read in both. Invalid prices must return 400 and stale edits 409. All 50 local cost, ownership and offline checks passed. The save implementation is unchanged.
