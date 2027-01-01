# Playing now and year rollover · 1.3.3 review

## Seven days on the widget

A game outside the five leaders showed zero minutes on the widget. Only the leaders were checked for this figure. Keep that fast path, then sum the live game's tracked minutes over the same inclusive dates and with the same exclusions as the weekly brief. This reads existing play without changing it or adding the live timer twice.

The failing case showed 0 for 23 minutes. The regression checks a game with no play, six busier games, a session exactly seven days back that stays out, 14 minutes six days back plus 9 minutes two days back, an independent live timer, two additional minutes after refresh and the usual leader when nobody is playing.

The six glance checks passed in UTC, New York, Kathmandu and Auckland. The wider run of 345 tests passed against the base server plus the widget change and the calendar test corrections below. It covered presence, Home Assistant, weekly figures, recommendations and TV reports with disposable libraries and in-memory HTTP connections on Node 26.15.1.

## New Year's Day and daylight saving

The original progress tests assumed room for two hours of play in the current year. The chart fixtures expected a race before the first sync. All four failures reproduced in the first two hours of January 1 UTC. Freeze the progress examples at noon and use a populated December for the chart math. A separate January 1 check requires zero minutes, no race and intact previous-year platform history before the first sync.

A recommendation fixture also drifted an hour across the spring clock change in New York. Construct its Saturday sessions at local 23:00. The time window and the expected four-hour recommendation are unchanged.

All 66 cases passed in each of UTC, New York, Adelaide, Kathmandu and Auckland. No changes to production scheduling, date validation or the demo seed.
