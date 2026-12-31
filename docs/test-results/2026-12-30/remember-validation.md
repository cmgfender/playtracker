# Remember old games · date validation and recovery

December 30, 2026 · d5ee72bc0

A request for play early in 2001 on Super Smash Bros. Melee could pass preview even though the North American launch was in December. With hours attached the server quietly moved the selection to December. Without hours a different validation message could appear. An invalid year, last year or finish could leave the player hunting through a large selection to find the problem.

The server now rejects a period that ends before the known release month, including plans to keep playing into a later year. Where a period includes launch it still begins no earlier than launch day. Validation reports the affected selection and input for the interface to focus. The original library stays intact on failed preview and save.

All 22 new checks passed on the server and embedded engine in a run of 1,241 checks on Node 26.15.1. There were no failures, skips or cancellations. Lint and type checks passed. The tests use temporary libraries and in-process HTTP streams. No browser or physical device is represented by the embedded engine checks.
