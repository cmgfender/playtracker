# History replay, December 15 (local time)

A two-hour run started at 20:23:40 ET against the code in #187. The original run stays on that code. Replays of corrections run in a separate copy. The first Linux pass on #185 passed 2,931 tests, including the downgrade listener and Xbox retry tests that the Mac sandbox could not start. The one test requiring root passed separately inside Docker in the same job.

## Findings and replays

- Steam, Australia/Lord_Howe, seed 107. Clock tolerance let a 109-minute session end 118.158 seconds into tomorrow. The launch is still its identity and the counter still supplies minutes. The end now stops at the report time. Repeated reports with the clock on time and 30, 118.158 and 120 seconds ahead no longer put time on the next day. All 36 provider, sync and stress checks passed on this replay.
- Xbox daily reports without live activity, Europe/London, seed 109. The entire 224-minute change was assigned to a single sitting across another game's known end. PlayStation also failed in Pacific/Apia, seed 116. For providers reporting one title at a time, conflicting inferred starts from a report are now left as a time range. Exact sessions keep their observed times. Both orders of the same report passed for Xbox and PlayStation, including a repeat with 321 total minutes. All 11 Apia simulation checks passed.
- Samoa, Pacific/Apia, inference seed 64. Midnight skipped to 01:00 in 2010. Carrying that hour into the next date put 2.5 of 60 minutes onto a day with no room in the reduced example. Each day now ends at the next actual midnight. A second regression crosses the missing December 30, 2011. All 20 invariant checks passed here, including the 4,000-game sweep.
- Test defect, America/Los_Angeles, seed 120. The generator let one long sitting end at 18:29 and the next start at 16:42 on March 20. Space out the same plays and guard the generated input against overlap. All six stress variants passed. The day limit is unchanged.

## Remaining investigation

With only a last launch and total playtime, Steam can hide an earlier sitting. Two of 70 daily histories exceeded the 12% day attribution error limit even though the total was right. A trial that split long sessions sooner raised mean error from 3.33% to 6.21% across 500 more synthetic histories and was discarded. No error threshold has been relaxed. These results are separate from the clock and overlap fixes.
