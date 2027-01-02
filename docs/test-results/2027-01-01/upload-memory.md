# Upload and local engine memory · 1.3.3 review

A large incoming request held all its chunks plus a second buffer for the joined file. Start filling the final buffer once a quarter of a known-size upload has arrived. Check actual bytes against the route limit throughout. Never allocate on a header alone. Unknown lengths keep the old streaming path. The local engine can reuse a single complete incoming buffer and avoid concatenating an already assembled response.

On Node 26.15.1, a synthetic 64 MiB body in 64 KiB blocks increased peak resident memory over the starting value by 127.1–127.7 MiB before and 111.3–111.9 MiB after, three fresh processes each. This measures receipt of the file. Parsing and importing rows require additional memory.

873 focused checks passed locally, including API, file import and confirmation, CSV, GameTrack, embedded engine and authentication. HTTP checks used local in-memory transport. The new tests include byte boundaries, early returns, oversized bodies, interruptions, malformed length hints, matching a preview to the exact bytes and keeping replies independent. Lint and type checks passed. The PC helper verification still runs on the original request bytes when the branches are combined.
