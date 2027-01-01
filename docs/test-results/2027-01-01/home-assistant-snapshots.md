# Home Assistant snapshots · 1.3.3

Tested January 1 against server main at 97de4df. Both new cases failed before the fixes.

- Out-of-range sign-in or sync timestamps stopped the entire state response with “Invalid time value”. Omit the bad date only. The other accounts, health indicators and valid sign-in dates remain visible.
- Seven-day trophy counts accepted future dates through the start of the day after tomorrow. Count seven local calendar dates, with tomorrow excluded. Use the same first day for platform minutes.
- Every update copied and parsed all provider state. Select state only when it can contain a renewal deadline. Continue reading current account status every time.

Node 26.15.1 local synthetic measurement with 5,000 games, four accounts holding 1,289,023 bytes of state, four warmups and 100 snapshots. Median fell from 3.745 to 1.578 ms and p95 from 6.411 to 2.616 ms. Local timings vary with machine load.

194 focused server tests passed without skips across Home Assistant, timers and reporting. The optional timing sweep passed another 2,844 combinations of overlapping sensors, late totals, missing stops, reporting order and play length. HTTP checks used the server handlers in memory. No live services or customer data used.

Checked alongside #818 at b702388. Kept its dashboard calculation and the local calendar boundaries for platforms and trophies. All 200 combined Home Assistant, timer, reporting and glance checks passed with no skips.
