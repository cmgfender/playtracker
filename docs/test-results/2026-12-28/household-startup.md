# Household startup · December 28, 2026

The startup tests on #636 at 8add726 ran the boot function without its new household imports. 25 existing cases stopped at the first call to takeHouseholdLink. This was a failure in the test setup. The normal app imports the function.

The updated Household branch at `f5a425bb` now includes the import correction and a new live-status check. The remaining change adds both link regressions to that client. It loads the real fragment reader and status request from household.js, using the same history, location and network fixtures as boot. Two new regression tests also failed before this change.

- An invitation and an address check each remove their fragment before the first request. After a connection failure, retry keeps the purpose of the original link. A solo server receives only two status reads and shows the appropriate explanation.
- A cached status cannot make a fresh invitation look valid.

## Local checks

Node 26.15.1, disposable libraries and an in-memory HTTP connection for local server tests. No remote accounts or production requests.

| Run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Household and startup before the fix | 41 | 25 | 0 |
| Household and startup with both regressions | 68 | 0 | 0 |
| Combined with #650, #664, #667, #669, #682, #700, #703 and #708, including upgrade copies | 83 | 0 | 0 |

The combined run used a temporary checkout. It kept the new model.offset from #636 and the showTab callback from #708. Upgrade copies used the member’s private directory and were mandatory on the server. The branch itself changes only tests and these notes.

The updated Household and startup run passed 69 of 69 checks on `f5a425bb` with both link regressions. The startup file passed lint. Browser navigation, actual network sockets and device testing remain separate checks.
