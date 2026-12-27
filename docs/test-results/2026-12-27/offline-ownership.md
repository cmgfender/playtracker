# Ownership details after disconnecting

December 27, 2026 · Vestigo server 1.2.0 at 81fa5a2 · synthetic libraries

## What went wrong

- A connected phone page saved a change from First Pass to Second Pass at $12.50. The server returned the new name and price. Reloading offline showed First Pass. Updating only the saved name left the price blank.
- A service worker replay changed a $49 purchase to a subscription. The offline detail and saved collections retained old ownership fields. A direct purchase price change in the phone layout could mask this problem by reloading the detail.

## What changed

The browser and the server-connected phone page now apply confirmed ownership fields to existing offline copies. When a game moves into or out of an ownership filter, the first saved page uses the previous detail to update its rows and totals where available. The saved Settings copy receives the confirmed subscription rates in hundredths, including a free plan or a cleared rate. Prices are kept out of unrelated games. A stale price reply cannot replace a more recent confirmed price table.

## Verification

- 109 checks passed on this branch across offline copies, startup, older browsers, phone layout, display preferences, prices and ownership. Includes delayed reads, conflicting replies, invalid saves, previews, empty and free plans, removal, list membership and isolation of session details.
- A phone-layout browser test failed on 1.2.0 with First Pass still visible. It passed here after editing the name and price, cutting API access and reloading. This used the server-connected web page with IndexedDB and a simulated network interruption.
- With the subscription and PlayStation changes also applied locally, 219 focused checks and 27 browser checks passed with zero skips. The phone flow used the new combined save route in this run.
- Tested locally with in-memory HTTP and a disposable service worker cache. Physical devices and a deployed browser installation were outside this check.
