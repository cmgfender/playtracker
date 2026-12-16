# Account recovery and stale connections

The original fix in #185 assigns a fresh account ID after removal and checks Steam profiles independently of API keys. The first full run exposed four older provider fixtures that modeled different people with one profile and different keys. Those tests now use distinct synthetic Steam IDs while retaining the original cache and error assertions.

The expanded suite adds two users reporting the same external game ID, restarts after upgrading a database that predates the account counter, settings and usage cleanup, signing back in after a failure, and attempts to change a populated Steam profile. The 47 local lifecycle checks passed on Node 26 with synthetic providers. Test databases are disposable.

The connection form could also save the first set of credentials after someone changed the profile or dismissed the form while a test request was still running. Pending checks now expire when details change or the sheet closes. A rejected key prompts a correction. Only a service outage presents the option to save and retry. Unlinking explains the time at stake and how to pause without deleting history.

Ten browser cases cover cancellation, edits during successful and failed checks, bad keys and service outages with responses held until the user acts. For the actual run status use the PR checks. This is simulated provider coverage. It does not certify live provider authorization.
