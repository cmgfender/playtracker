# Session changes on a second device

December 24, 2026 · release/1.1.1 at 801d821 · synthetic libraries

## Reproduction

Opened a GoldenEye 007 play recorded on N64. Another client changed that copy to Xbox. The original editor still deleted the play. Excluding the copy from totals had the same effect. A bulk request could also affect another selected play that was still current.

## Change

The session version now covers the game, copy, console, device, account identity and exclusion state. A list and an individual editor use the same version. The check runs before the first edit, including for previews. An outdated request with a version gets a conflict and the user can reopen the play. Existing clients that omit versions keep their previous behavior.

Ordinary history reads do not extract these additional fields. Private identifiers stay out of the responses. Artwork and routine metadata updates leave the editor valid.

## Verification

- Reproduced a stale delete on both runtimes. Twenty stale action cases accepted outdated previews before the fix.
- 24 new cases cover both runtimes, previews and commits, single and bulk edits, unchanged neighbors, fresh retries, replacement copies, privacy and benign refreshes.
- 588 local tests passed across 13 files with zero skips. Coverage includes account and copy changes, session correction, repeated imports, history and totals. Local requests used an in-memory transport. No live library or account was used.
