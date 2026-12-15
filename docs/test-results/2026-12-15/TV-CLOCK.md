# Apple TV clock and calendar totals

## December 15, 2026

The TV previously received rounded hour, weekday and grid values, without the punchcard totals. The TV could describe the sum of those hours as all tracked play. Some tracked sessions have only a sync window. Those count toward play on a day but have no exact time to put on a clock.

The showcase now carries the existing punchcard’s timed, tracked and untimed minutes for the same 365 days. No session or estimate changes. A report with only untimed play still has no clock.

## Reproduction

- An isolated SQLite fixture with 60 timed minutes, 21 window-only minutes and two estimated minutes reports 83 overall, 81 tracked, 60 timed and 21 untimed. The two estimated minutes spread across four days round to one minute each in the calendar. The correct period total is two.
- Two short sessions spanning an hour boundary reproduce a one-minute difference between the rounded grid and the timed total. The TV uses the aggregate for percentages. It does not distribute the difference across hours.
- Reuse the period totals for summary numbers. The calendar is a per-day display. Its rounded cells are unsuitable for recomputing the annual totals.
- The observed library snapshot predates the additional fields. It shows the aggregate differences but cannot identify the specific sessions. Confirm exact attribution with a matching punchcard report.

## Verification

The three new SQLite tests passed under America/New_York, UTC and Asia/Kathmandu. The two tests for missing clock totals failed before the change. A local sandbox denied binding a loopback port. For this check only, temporary copies of the existing TV suites used the embedded request adapter and the real server handler, with their assertions unchanged. All 22 cases including the new ones passed. No personal library data or local adapters are included.
