# Add play preview · December 30, 2026

If a player typed before the saved eras arrived, reading the sentence when they arrived started a preview immediately. A separate field timer asked the same question again, potentially replacing the buttons while the player was choosing one. This appeared as a failing iPhone web interaction in [the checks on #761](https://github.com/cmgfender/playtracker/actions/runs/52814938228/job/163485827320).

Kept one pending preview for the sheet and its fields. Changing the sentence also disables the previous account-hours question immediately.

## Checks

- Reproduced the duplicate with a held reply in the actual form handlers. The old sequence asked twice, then accepted a separate play. The new sequence asks once and accepts once, with either delayed or already loaded eras.
- 399 local checks passed with no skips for history, sentence parsing, remembered games and playthroughs. Lint and type checks passed.
- The existing iPhone browser case now intentionally holds the eras response and checks the number of requests before and after the tap. This case requires browser CI.

```sh
node --test --test-concurrency=1 test/playtext.test.js test/history*.test.js test/suite/playthroughs.test.js test/librarian-memories.test.js
```
