# Saving when the app loses a reply

December 15, 2026. Local iPhone, synthetic SQLite library.

- Reproduced a 60-minute play becoming 120 minutes by discarding the first successful response and repeating the session. The native quick entry already distinguishes a missing confirmation from an input error. Applied the same precaution to the detailed form, full Add play sheet, Add game and Remember old games.
- A blank end time serialized as null. The local engine interpreted it as now. Require a valid end time in the detailed form and validate each duration field before writing. Preserve the note and the rest of the form while the person corrects the problem.
- An interruption after part of a multi-session entry let the user save the whole thing again. Preview every session before writing on the phone. After a partial or unconfirmed write, replace the save action with a direct link to recent fixes and show how many changes were confirmed. A multi-session sentence still uses individual requests. Stopping the process can leave the earlier entries committed.
- Fifteen browser cases in test/suite/ui-e2e-phone-save.test.js check malformed and lost replies after a real write to a disposable database, including a second session and a remembered win. They also check five invalid inputs and a corrected save. Each test checks the stored result separately.

No live library was used. This prevents an accidental repeat from the same sheet. A person can still intentionally enter identical sessions from a new sheet.

## Typed amounts

“1 hour 30 minutes yesterday” was read as 30 minutes. “1h30m” was missed entirely. Two dated amounts joined by “and” could overwrite one another. Read mixed units together, show the exact time beside the editable field, and ask the person to clarify alternatives. Confirmed 1,440 duration combinations inside the 122 passing text tests. Added one phone-sized journey each for server and local mode, from “one hour or 2 hours” to two sessions totaling 135 minutes. Local mode also avoids pointing to a nonexistent Vestigo server on a failed title lookup.
