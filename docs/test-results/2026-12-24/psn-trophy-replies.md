# PlayStation trophy lookup recovery

December 24, 2026 · release/1.1.1 at 801d821 · simulated replies only

A two-game library said both games were finished after PlayStation returned a mapping for just one. The next healthy sync left the other game without trophies or unlock dates. Missing lists were cached as empty. A malformed list could abort the batch, and a missing identifier could send a request for an undefined set. A game with three sets stopped after two and was marked complete.

The provider now checks each mapping before caching it. An explicit empty list still finishes a title. Missing or invalid answers follow the existing retry policy. Valid neighbors are processed, repeated identifiers are collapsed and all distinct sets are eligible within the existing call budget.

## Checks

- All 10 new cases failed on the old revision and passed after the fix. They cover recovery on the next successful sync, repeated empty replies, valid no-trophy titles, the cache, request limits and three sets. The two-game recovery retains all 1,800 minutes.
- 265 provider, sync and connection checks passed with zero skips.
- 102 checks passed with the pending PlayStation add-on and session changes included. The local integration retained both the outage flag and add-on names when combining #514 with #505. No shared branch was merged.

No real provider account, production library or quota was used. Existing titles previously counted as complete are not rewritten by this change.
