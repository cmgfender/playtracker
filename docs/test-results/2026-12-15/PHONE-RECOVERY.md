# On This iPhone after an interruption

December 15, 2026. Synthetic accounts and local phone libraries.

- Replayed the actual Sync now completion code with the same account, missing history, a failed read, an unfinished run, a warning, an unrelated account and an offline service. Before the change, all but the service error showed “Sync complete · no new play”. An open explanation was closed in every case. After the change only the confirmed successful check shows success and help remains open in all seven replays.
- Each result must belong to an expected account and finish at or after the check. An already running import may finish after a tap. For Sync all, one account cannot confirm the entire batch. New games get a count even when no new session was recorded.
- A network error previously showed a hostname. Use a plain connection hint without asking people to replace credentials. Keep real sign-in failures distinct. Drop the promise to retry automatically on a manual schedule. Keep warnings visible on Today and show paused accounts as paused.
- Avoid the delayed page replacement after Sync now and the reload when Wi-Fi returns to a local library. A status refresh leaves edits, help, expanded sync history and platform notes open. Reset busy controls after three consecutive failed progress reads. A history read failure leaves Accounts accessible with a retry button.
- The browser suite adds 18 cases in test/suite/ui-e2e-account-lifecycle.test.js, including returning to an unfinished title, an interrupted progress check, missing history and a paused account with an old error. These exercise the shared phone UI using synthetic providers. Real iOS suspension is outside a browser test.
