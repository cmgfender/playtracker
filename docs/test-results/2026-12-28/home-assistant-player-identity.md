# Home Assistant player and timer identity

The live report and the state endpoint used to give two accounts the same title, platform, game number and start time. Both now include a separate opaque session key and local account number. The key stays stable through the first library match. Neither the platform's raw identifier nor a hidden game is sent in these fields.

The earlier discard request could act on whichever timer was running when it arrived. A distinct discard action requires the timer ID. A server predating it cannot accidentally accept an unguarded discard. A refused action should never be retried against the replacement timer.

Four focused cases initially failed. Added a fifth case for a game hidden while its timer runs. All 70 checks in the files below passed on Node 26.15.1. Another combined run passed 220 checks including the pending Home Assistant and presence fixes. Counts overlap. The local runs used in-memory HTTP streams and synthetic libraries.

```sh
node --test test/homeassistant*.test.js test/reporting.test.js test/timer.test.js
```

No live games or existing sessions were changed.
