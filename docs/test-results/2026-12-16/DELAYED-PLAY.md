# Two delayed minutes created a day of play

December 16, 2026 · synthetic counter and live presence

One of the 600 fresh histories (seeds 2001–2100) failed. On March 16, Steam reported a launch at 7:22:18 p.m. The first live reading came at 7:24. Several reports carried the previous total. When the correct 53-minute increment finally arrived the next day, Vestigo placed 51 minutes on the actual evening and two minutes on March 17. That user would see 41 active days instead of 40. The game and lifetime totals were already right.

Use the matching launch for a single uncredited observation when the entire increment also fits its last reading and close. Never cross the observed end for a sub-minute rounding difference. The earlier start must be within five minutes of the first poll. Check that neither another game's live span nor an existing session occupies that time. Preserve the raw observations and skip the adjustment for offline totals, multiple launches or competing evidence.

The first four short reproductions failed. Four negative controls already passed. A fractional timestamp case caught a mismatch between the simplified reproduction and the generated history. All nine now pass, as do seed 2058 and all 645 targeted checks. No change to the simulator's expected day count or its comparison rules.

```sh
node --test test/history-placement.test.js
STRESS_TZ=America/New_York STRESS_SEED=2058 node --test test/stress-history.test.js
```

This fix concerns an observed launch and delayed total. It cannot tell two histories apart when a service provides identical daily totals and no observations. Existing estimated times remain editable.
