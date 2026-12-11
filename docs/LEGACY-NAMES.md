# PlayTracker names still carried

Vestigo was called PlayTracker. These old names are kept so existing installs update with nothing
to change. Each one costs a little: code paths that read two names, a second image, duplicate
metrics. They go together in **2.0**; until then nothing here is removed.

| Old name | Where | What still uses it | Remove in 2.0 by |
| --- | --- | --- | --- |
| `PLAYTRACKER_*` variables | `src/env.js` (`PREFIXES`), `src/db.js` (`PLAYTRACKER_ALLOW_NEWER_DB`) | Unraid `playtracker.xml` installs, old compose files | Dropping `'PLAYTRACKER_'` from `PREFIXES`, after the startup log has warned for one release when one is set |
| `PLAYTRACKER_DATA=/data` in the image | `Dockerfile` | Installs that set `PLAYTRACKER_DATA` themselves | `ENV VESTIGO_DATA=/data` once old variables are gone |
| `playtracker.db` file name | `src/env.js` (`LEGACY_DB_NAME`) | Installs created before the rename | Keep reading it (renaming a user's file is not worth the risk); stop creating it (already the case) |
| `ghcr.io/cmgfender/playtracker` image | `.github/workflows/docker.yml` | Every existing container pulls it | Stop pushing it after 2.0 is announced in its release notes |
| `unraid/playtracker.xml` template | `unraid/` | Unraid installs from the old template | Remove after the image stops |
| `playtracker_*` metrics | `src/server.js` (`/metrics`, both series) | Existing Grafana dashboards | Drop the second `series('playtracker')` |
| `pt_session` cookie, `pt-*` local storage keys | `src/auth.js`, `public/index.html`, `public/app.js` | Signed-in browsers, saved theme | Keep: renaming signs everyone out and resets themes for no gain |
| `pt_` API tokens | `src/auth.js` | Tokens made before the rename | Keep: they are looked up by hash, nothing special-cases them |
| `"format":"playtracker-export"` | `src/services/importer.js` | Export files and scripts that read them | Keep: it is a data format id, not a name |

Release order for 2.0: warn in the log for one release when a `PLAYTRACKER_*` variable is set, then
remove the variables, the second image and the template, the duplicate metrics, in that order.
