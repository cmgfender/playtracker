# Choosing Steam days on a phone

December 16, 2026 · review follow-up to #205 · test libraries only

## Problems and fixes

- The session editor hid the day breakdown until the player opened a second screen. Show both calendar dates and exact estimates together. Read the date keys as calendar days so a western time zone does not move a label to yesterday.
- Splitting a report required converting hours to minutes and subtracting from the total. Edit hours and minutes on either day. The other updates automatically. Use **All here**, **Split evenly** or **Reset estimate** for common choices. If there is an odd minute, the later day receives it when splitting evenly.
- A day may cover just the hour after midnight. Limit each day to the portion inside the Steam checks. Hide shortcuts that would exceed those limits. Reject incomplete, fractional or out-of-range entries and immediately disable Save while the preview is stale.
- On other Librarian fixes, arrow keys inside fields could change the selected fix and hide the field. Move between options only when the key comes from an option itself. Preserve normal editing for number and text fields.

## Verification

The Chromium cases in `test/suite/ui-e2e-phone-save.test.js` exercise the iPhone web interface and server interface at 360px. They check the current dates, both all-day actions, an even split, reset, malformed fields, correcting from either side, 44px controls and horizontal fit with normal and doubled text. The three-hour save must persist 75 and 105 minutes, one personal note, and no invented clock time.

A separate year-boundary fixture gives the second day one hour of capacity. The five-hour, one-minute total must stay intact across invalid edits, a shortcut and reset. A keyboard fixture checks both native number stepping and arrow navigation between options. The last two fixtures isolate the controls. The first fixture uses the real save endpoint and reads the resulting records back independently.

The server and packaged engine use the same web files. Chromium does not check VoiceOver, the iPhone keyboard or the physical phone. No changes to existing libraries, tester settings or production services.
