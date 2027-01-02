# What should I play? · January 2, 2027

- A rainy morning or afternoon became a rainy night. Quiet Saturday mornings became Sundays. Read the whole scene first, with separate evidence for daytime and late-night suggestions. Checked all seven days plus no weekday across four times of day.
- “Nothing scary or stressful” asked for tense games. Read linked exclusions together before matching either a mood or genre. Distinguish online and couch co-op and keep movie comparisons out of game titles.
- “I have 30 minutes” searched for words. Recognize a session budget separately from story length. Tapping another time replaces it and keeps any remaining search. Exact titles containing “Old” and “New” can still be found.
- The phone picker could extend beyond the visible page. Size controls to the available card width, wrap the reasons beneath the cover and use two actions per row. Clearing the search field also clears applied words. Put permanent dismissal under More with Undo.
- Four checks failed before the fixes. All 88 focused server checks passed with temporary libraries on Node 26. Added browser checks for 320, 360, 390 and 430 pixel widths, enlarged text, typed times, clearing and permanent dismissal. Browser results are tracked in the pull request. A physical Safari check remains separate.

## More searches

“Fantasy without dragons” was returning games about dragons. Unknown exclusions now remove matches from titles, tags and summaries instead of selecting them. When nothing supports an exclusion the picker reports it. These are catalog searches, not guarantees about a game's content.

Added checks for chained exclusions, jump scares, roguelikes, short time entries, co-op on the couch and rainy morning coffee. Three checks failed before the follow-up. All 89 picker checks passed independently, and all 95 passed when combined with the first-choice changes in [#830](https://github.com/cmgfender/playtracker/pull/830).

## Browser checks

[The browser run](https://github.com/cmgfender/playtracker/actions/runs/53313494046/job/165105731839) passed all four phone widths, enlarged type, the typed query, clearing and changing time, and dismissal with Undo. The separate check that lists all options in More still expected five instead of six. The exact list now includes Never suggest this game, between Not in the mood tonight and Not for me. The follow-up run covers the rest of that flow.
