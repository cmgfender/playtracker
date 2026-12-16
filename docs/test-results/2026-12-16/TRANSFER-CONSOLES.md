# Console identity in transfers · December 16, 2026

## Reproduction

On server fc88f6af7d92, importing a standalone Nintendo 64 GoldenEye 007 win into a phone library with a manually added Xbox GoldenEye 007 changed the Xbox status to beaten. The two entries shared the same game ID. The original file did not need a group number because it only had one version. A separate export of a manually added game dropped the console label in both JSON and CSV.

## Correction

Keep the console label on manual rows when exporting, and restore that label on a new manual entry. Consult the actual console before reusing a manual entry, even when copy numbers have changed. Check existing consoles when considering a title match with an explicit system on either side. Keep the grouping of multi-entry games exported together. The ordinary account reconciliation rules and anonymous spreadsheet totals remain in place.

## Verification

All 36 initial regression cases failed against the previous importer and passed after correction. A second matrix exposed the reverse case of a platform file importing into a remembered game. The final local Node 26 run passed all 56 transfer cases plus 14 existing merge tests. Coverage includes both file formats, repeated imports, reversed rows, custom labels, aliases, and notes and status across four pairs of systems.

The Mac sandbox cannot bind the loopback port for the HTTP tests. The full Node 26 job runs separately in CI. Use `node --test test/transfer-consoles.test.js test/merge.test.js` for the in-memory cases.

This corrects future transfers. Old exports missing a manual console label cannot establish which console was intended. Re-export from the original library when possible. Existing user libraries are not automatically rewritten or split.
