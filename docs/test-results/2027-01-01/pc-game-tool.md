# Vestigo PC Game Tool · Alpha

## January 1 · 1.3.3 review against #813

- A rejected Galaxy profile could still save PC play and presence. Validate the launcher first. Confirmed by a mixed report with the wrong profile.
- An unsuccessful setup could appear connected because another PC had synced. Record successful receipt only after processing and wait for this device.
- Lutris lost modern play dates and could replace a counter with a second installation at zero. Preserve the highest counter and latest valid date. The synthetic 2026 fixture retains 240 minutes for Hades and 90 minutes for Fez.
- Opening setup used to mint a key, and the installer command contained that key. Create it on request and ask for it separately. The UI offers file import before linking an account.
- Remove the Windows report dump. Start with the selected source. Computer name, live activity, Steam and Xbox timing and extra discovery require a choice. Local pause blocks reads and reporting. Server pause blocks ingestion per device. A signed status check can resume acceptance but cannot override a local pause.
- On Node 26, 111 focused server and account tests passed locally, none skipped. HTTP tests used the application handlers with an in-memory transport. Lint and JavaScript type checks passed. No live library was used.

The Windows job exercises the compiled helper and resource limits. Linux tests use temporary launcher records and scheduler substitutes. Browser cases cover phone and desktop. Check those results separately. A real interactive Windows tray, Smart App Control and Steam Deck hardware still need hands-on verification.

### Windows follow-up

The [first Windows run](https://github.com/cmgfender/playtracker/actions/runs/53218168937/job/164802316159) passed all 11 cases. The executable was 55,808 bytes. With 138 processes, private memory was 36.35 MiB and CPU averaged 3.1 ms per look. This is a measurement on one runner, with the test interval shortened to two seconds.

A pending request could hold Quit or Pause until timeout. Cancel the request when the player changes permissions, pauses or quits. Refresh the tray when status changes without an extra polling timer. Drop the history of unrelated paths, only collect optional app names when enabled, and clear the game index on pause. Added an isolated Windows check exercising the menu callbacks with a stalled local server.

### Memory · Galaxy reports

The previous upload built four table strings, concatenated them into one large string, copied that into a second report, encoded it separately to sign and send, then buffered the request. Keep UTF-8 blocks, flushing between rows at 16 KiB. Hash and write the same blocks with an exact content length. A retry can reuse the snapshot. The helper does not truncate an unusually long field.

Local Node 26 checked 89 cases across the helper, Galaxy, PC and associated suites. All passed. The platform-specific scripts require separate runners. The Windows test now reads 12,000 additional synthetic titles, checks shared block identity, byte count, digest, replay, store filtering and JSON row integrity. Only the disposable Windows job installs the helper. Use private bytes for comparisons. Windows can trim the working set independently.
