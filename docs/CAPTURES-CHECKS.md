# Captures and On This Day

[Feature request #278](https://github.com/cmgfender/playtracker/issues/278) · Review pending · No release assigned

The original checks below used a 1.0.11 server base with synthetic libraries. This branch includes the server changes through 1.0.13. No new image or version is assigned here.

## Scope for release tracking

- The optional read-only folder serves shared captures. Leave it unconfigured to keep using only a private phone album.
- A phone can request visible games and recent play history without reading any server captures. It validates a selected release against the current list of games before saving locally.
- Verify the album without a folder first, then with a missing mount and a populated folder. Compare playtime and shared assignments before and after each check.
- Ship the server first when scheduled. The matching iPhone changes and hardware checks are tracked separately.

## Review on the 1.0.16 base

- Saved matches were tied to a file's inode number and creation time. Unraid's user shares give files new inode numbers after a restart, and its mover changes both. Each would have dropped every correction, and an open page would have lost its pictures. A file is now known by its path inside the folder, size and modified time. When its inode or creation time differ from the saved ones, the first and last 64 KB are compared with those of the matched file, so a different picture with the same name, size and time still asks for review. Only files with a saved choice are read, once per move or restart.
- A match was dropped when its game was renamed, gained a platform or was merged into another. It now stays with the game. If the game is gone, the copies it held (such as `steam:620`) lead to the game that has them now. A game whose platforms were all replaced still asks again.
- NVIDIA names, Game Bar names with AM or PM and Nintendo Switch names were not read. The first two now give a title and all three a time.
- The configured folder may be a link. Links inside it are still skipped.
- These run in `test/captures.test.js` with temporary files that are copied and renamed to change their inodes. They do not stand in for a real Unraid share.

## Review on the 1.0.13 base

- Opening any page could stop before sign-in. Captures built its search index while the app was still loading its page registry. It now reads console names when the Captures page opens. The new `test/captures-startup.test.js` imports the real entry point in an isolated process and checks that startup reaches the sign-in status request without fetching captures. It reproduced the initialization error before the fix and passed afterward. The combined host run on Node 26 passed 142 checks including this one.

- The initial compatibility checks found that the PlayTracker Unraid template lacked the optional Captures fields. Both templates now offer an empty, read-only mount and an optional folder variable. A temporary two-folder test verifies the old variable works and an explicit Vestigo path wins.
- The web UI check found four literal symbols. Search still ignores trademark, copyright and registered marks. Video cards use the existing play icon and an **Open clip** label. The browser requests the clip when its review opens.
- The local phone-to-server check crashed in the native SQLite iterator on Node 23.9. Catalog reads now use `all()` and reuse session rows. A regression checks the 50,000-session boundary, the partial history indicator, daily estimates and game-only reads.
- 27 Captures tests and 114 paired script checks passed on Node 26.15 and in three repeat runs on Node 23.9. Five focused web design and packaging checks also passed on Node 26. Both Unraid XML files parsed. All libraries and folder contents were synthetic.

## Changes during capture review

- The iPhone had checked the sign-in without rechecking the chosen release. It now compares the visible ID, title, creation time and set of platforms immediately before saving. Album membership and the active review are checked again after the read. A stale selection preserves the entire batch. The current server returns the visible game list without session history, and 1.0.11 uses paged reads. Neither path sends the selected ID or a capture to the server.
- The shared folder checks the same fields after checking the files. It offers **Refresh folder** on a rejected choice. The picker and folder list stay separate from the private gallery. New decisions store the systems with the existing identity. Earlier records with no platform snapshot retain the previous ID, creation time and title checks.
- Full-width copy numbers could select a sequel. Both matchers now normalize character width before parsing. Equivalent widths, sharp S and accented Latin names match consistently in the covered cases. Equivalent titles across releases require review. A real sequel number and a four-digit release year are preserved.
- All 172 change combinations and 189 filename comparisons passed with synthetic data. The checks exercised the actual native store, SQLite reader, server handlers and bridge scripts. They do not cover live device timing or an edit arriving after the final server response.

## Focused results

- 23 server checks passed under Node 26.15.0. Run `node --test test/captures.test.js`.
- The checks invoke the server handler against SQLite in memory with temporary media fixtures. They cover filename matching, Steam folder IDs, ambiguous copies, date validation, ranges, sign-in, unavailable mounts, folder traversal rules, correction and reset, hidden games and widget rollover.
- An additional 34 script checks and 20 phone-to-server checks used local synthetic fixtures. Three of the latter used the older server snapshot.
- A separate embedded engine check passed with networking disabled. The iPhone received a dated memory without using a server folder.
- Changed JavaScript passed ESLint. Unraid template XML parsed. WebKit and browser rendering still need hands-on testing.

## Choosing a source and recovering from mistakes

- The folder view had no exit on iPhone. **Close server folder** now clears the list and selections. Choosing the private album also clears the shared view. Late folder replies and completed writes cannot restore a closed view. A submitted write may still finish on the server.
- A folder outage could look like a configuration problem. Setup instructions now require an explicit unconfigured response. An uncertain save prompts a refresh. A review from a previous sign-in cannot send a new edit.
- The folder grid and game filter now show the platform for matching titles. The test uses the Nintendo 64 and Xbox releases of GoldenEye 007.
- With an existing shared correction, the phone’s catalog and sign-in requests returned no file identity and left every stored folder choice and play session intact. The local checks also cover a permitted password-free address, a refused address and an expired cookie.
- Simulated page events cover the album-capable app, earlier app and web, starting from More, an existing game or a missing game. Each starts against a missing, empty or populated folder.

## Additional local checks on 21 December

- Two reviews of the same item could overwrite each other. Each listing now includes a version for each choice. The client returns those versions when saving. The server validates the whole selection after checking the files, rejects stale batches with HTTP 409 and returns fresh versions on success. Simultaneous conflicting requests produced one save and one conflict. A 500-item assign and reset succeeded. Selecting 501 changed nothing.
- A replacement file could inherit a previous assignment when the name, size and time were identical. The folder index now includes inode and creation time in the file identifier and validates them before serving or assigning a capture. An earlier prototype’s folder choices can require review again. The 1.0.16 review above replaces this rule. No image or video bytes are needed for matching.
- Unknown and conflicting Steam folder IDs no longer silently override other evidence. A number shared by a game title and another game's Steam ID stays in Review. Matching preserves Japanese voicing marks and supports equivalent Unicode spellings. Long playtime estimates stay labeled as estimates.
- The picker stopped at 25 titles. Search now includes aliases and console nicknames, handles combinations such as “GoldenEye N64”, skips stale suggestions and lets the user see the rest of the results. The supplementary checks use simulated DOM events. Browser layout still needs a visual check.

## Findings and fixes

- A subscriber choosing an iPhone album previously triggered the server folder listing. The new phone client can read its library and check sign-in without listing the folder. Tested with password authentication, a missing mount and an empty library.
- Copy numbers could turn originals into sequels. An ambiguous suffix now requires review. Explicit release years and Steam IDs survive parsing.
- The server now distinguishes intentionally unassigned captures from corrections whose game became unavailable. Intentional choices stay in All and leave Review until reset.

- A replaced file could be assigned from the five-minute index. A batch now validates the identity and metadata of every file before saving. The regression replaces one selected file and checks the entire batch remains untouched.
- A 75-minute game produced “Played” in the first fixture. TV requires 120 minutes before labeling the first recorded day “First played.” The check now covers both sides of that threshold.
- An iPhone without another foreground or background run would lose its memory after midnight. The response now includes up to seven upcoming local calendar dates with prior tracked play. Hidden games, excluded entries, estimates and short sessions are omitted. The widget decides which date it can show.
- A file modification timestamp can reflect a copy. The interface labels that fallback and never assigns a game using time alone. Filename or Steam matches with conflicting tracked sessions require review.

## Still to check

Use a dedicated read-only Unraid mount with a synthetic library. Confirm sign-in, scrolling, video seeking, a missing mount and reattaching it. Review a game with several releases. Check a web-only login, a subscribed iPhone using the folder and album independently, and an older server. No live update or publication was performed.
