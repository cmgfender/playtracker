# When a sensor catches up

On #634 at f9323cc3 a second sensor could finally send its history and still lose the part the first sensor had missed. The first 30 minutes of a 60-minute sitting stayed at 30. In a different case 10 minutes fully inside a 30-minute sitting left the snapshot at 40. Seven of the first eleven new cases failed on the parent.

- For the same account, a single matching original play with continuous clocks can extend at either end. The session retains its ID and note. Only the missing minutes count, including after reading the full history again. A second player with different sensors has independent time.
- The first fix missed two more cases. A sensor started 20 seconds earlier and another ended 20 seconds later. Neither edge alone was a minute. Preserve each edge and round the full span, giving 31 minutes in either order.
- A missing row, edited clock, multiple possible matches or a known pause should not be filled by guessing. The fix acts on arriving readings. It does not reset old cursors or recover deleted history.

All 381 focused tests passed on Node 26.15.1, using synthetic sensor histories and local in-memory HTTP streams.

```sh
node --test test/homeassistant*.test.js test/two-devices-same-time.test.js test/several-accounts.test.js test/account*.test.js test/activitywatch*.test.js test/romm*.test.js test/tracker*.test.js test/presence*.test.js test/timer.test.js test/reporting.test.js
```
