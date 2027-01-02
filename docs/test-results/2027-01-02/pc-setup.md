# PC Game Tool · Windows setup and reconnection

For 1.3.3 · Alpha · January 2, 2027

## Separate gaming PC and server

Keep Vestigo running on the Linux server. On the Windows gaming PC, open the server’s usual network address in the browser and sign in to the intended library. In Accounts, choose PC games, or open the existing account and choose setup. Select Windows and review what you want to share. Download the PowerShell file, right-click it, choose Run with PowerShell and paste the private setup code when asked. Check the server and sharing choices before confirming. Keep the code private. Only use HTTP on a trusted private network. Windows policy may restrict downloaded scripts.

The Windows file is the same for all users. The setup code carries the server origin, the selected options, a per-PC key and the file checksum. It is separate from the download URL, script, command and logs. Setup checks the file version before installing. If the address starts with localhost or 127.0.0.1, it points back at the gaming PC. Open the server’s actual network address instead. No local Vestigo server, inbound gaming PC port or GOG Galaxy installation is needed for PC games alone.

## Faults reproduced and fixes

- A disconnected PC or a switch to Galaxy alone could leave a game live. Withdrawing only that computer’s sightings now recalculates Now Playing immediately. Removing the final helper account also clears Steam and Xbox sightings from the PC.
- Another computer’s heartbeat could revive an old player’s game after reconnecting an account. Each sighting now keeps the original account ID. The cached list no longer retains account configuration.
- A reused pairing number could inherit another computer’s last launcher scan. The server clears it when disconnecting and before returning a new pairing.
- Pausing a computer could stamp a successful sync. Withdrawing presence now skips the sync bookkeeping. A sessions-only report ignores live titles. Galaxy-only reports ignore stale game detection data.
- Replacing the local setup writes a new queue. If any play is pending or still open, setup now stops by default before touching the running tracker. It checks again after stopping the old process. Only an explicit discard allows the installer to drop saved play. No session is copied to another library.
- An unavailable launcher could prevent the tray from sending a change in sharing. The tray can now withdraw live play without submitting a library reading.

## Checks

- Nine new connection and sharing cases failed before correction. A separate unavailable-launcher case also failed. The two focused suites pass all 53 cases locally on Node 26 with synthetic libraries and in-process HTTP.
- A password-protected fixture served the exact Windows file. Tested setup code round trips for a named Linux host, LAN IPv4, HTTPS and IPv6, plus non-ASCII folders, loopback warnings and retrying a completed session without duplicating the hour.
- The three server suites including the GOG parser passed 73 checks. A separate simulation exercised 216 combinations of controls, server origins and clipboard support. These simulations do not render a browser.
- Two simulated PCs delivered 72 sessions before and after restarts, pauses, retries and replacement keys. All 5,400 minutes stayed attached to the expected sessions. The server's prepared assets returned the same Windows file across 12 combinations of host header and compression.
- Windows PowerShell launched from a different shell could lack Get-FileHash and stop before setup. Use the same .NET SHA-256 file check as the command installer, with the downloaded bytes read directly. The negative cases still check that incomplete codes and mismatched files cannot install.
- Browser checks exercise the Windows download and the command alternative on desktop and phone. Windows checks exercise cancellation, stale files, pending play and actual setup through a separate HTTP endpoint. These need the platform jobs. A physical Windows gaming PC talking to a separate Linux machine remains a hands-on check.
