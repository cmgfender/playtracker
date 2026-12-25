# Backup download names

24 December 2026 · Reviewed against [#505](https://github.com/cmgfender/playtracker/pull/505) at `801d8211`.

The server stores a compressed backup as `.db.gz` and sends the unpacked SQLite database as `.db`. The response already named the download correctly. The link and the temporary link used after the version check both left the filename blank, so a browser using the URL as its fallback could offer `.db.gz` for a plain database.

The Settings link now supplies the unpacked name. The checked download copies that name. The URL, on-disk file, version check and server response are unchanged.

The Settings backup test reproduced the wrong suggestion twice in local Chromium with in-memory HTTP. That transport may affect fallback selection. The corrected test checks the link, actual suggested filename, version in the download URL and every response byte against the decompressed fixture. It also verifies that a stale selection cannot delete or download a replacement file. This check used a disposable library.
