# GOG file imports, January 1, 2027

Related to #806. In Accounts choose **Import GOG games from a file**, or go to **Settings → Import → Import GOG games**. The preview uses the playtime recorded by the selected launcher. No new service login or scheduled sync is involved.

## Findings and changes

- Lutris’s JSON listing lacks the store. Read the games table in pga.db, use the service field, convert fractional hours to minutes, and keep the highest counter and newest last play across installations of a product.
- A Heroic folder can hold several stores and unrelated private files. Read just the GOG cache and matching timestamps in the browser. Send only the played titles and the fields needed to match their times.
- Galaxy profile selection could be decided by someone else's Steam hours. Filter GOG releases before choosing. Offer a preview per person on shared PCs, and require a fresh choice when the saved profile changes.
- Two consecutive Galaxy account numbers above the exact integer range could collapse into one. Read SQLite userId values without rounding. Check the selected person's title, rating, hidden state and minutes independently.
- A Galaxy CSV can combine several stores into one figure. Leave ambiguous totals out, explain why and point to the database for a per-store breakdown.
- Switching files or profiles must invalidate the preview. Keep the store and profile in the request that the confirmation checks. An older server that ignores the filter cannot enable the Import button.
- Updated the shared GameTrack table reader to unpack the file list after the request gained store and profile options.

## Verification

On Node 26.15.1 with synthetic data, SQLite and in-memory HTTP connections on macOS:

- 82 focused tests passed across test/gog-launchers.test.js, test/gog-galaxy.test.js, test/launchers.test.js and test/import-preview.test.js.
- 1,114 passed across 50 import, export, backup and related test files, including the focused tests. None skipped.
- In a separate checkout with the relevant code from #810 at e2bcd44c, 126 passed, none skipped. This includes two local checks for previewing Heroic and CSV imports, connecting GOG and Epic, importing again and receiving the same sync. The 600 GOG minutes and 300 Epic minutes stayed at 900 total.
- Syntax checks, ESLint on the changed scripts and the project TypeScript check passed.

The suites overlap. The browser test in test/suite/ui-e2e-app-imports.test.js still needs a Chromium runner. Chromium could not start locally. No live accounts or real launcher databases were used. A database preview transmits the selected database in full to the user's own server. Galaxy can include sign-in keys. The CSV is an alternative.
