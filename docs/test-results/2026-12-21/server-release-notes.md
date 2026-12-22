# Server release notes

[Issue 284](https://github.com/cmgfender/playtracker/issues/284) · December 21, 2026

The System page shows notes for the installed server, using the matching version in the Unraid template. Settings → Help & contact → Version opens the same panel. Searching for “release notes” also opens it. Only Check for updates asks GitHub for the newest stable release. The check works independently of the game providers.

## Local verification

- 18 service and API cases passed on Node 26. They cover exact version matching, numeric comparison across major, minor and patch numbers, rate limiting, malformed replies, offline operation, a shared request for concurrent checks, stale results after a failed refresh, authentication and the local-only iPhone engine.
- Eight browser cases passed. On 360 and 1280 pixel screens the Settings link opens the notes and Back returns to Settings. The check preserves keyboard focus, ignores repeated presses, shows which version is installed, keeps remote markup as text and leaves System usable after a network failure. The on-device iPhone view does not offer a server update.
- Loaded the published 1.0.14 release as a local fixture and compared the notes with the [published text](https://github.com/cmgfender/playtracker/releases/tag/v1.0.14). Staged the files listed in the Dockerfile with and without the template. Both started successfully and used the published notes on request.

These checks used synthetic libraries, in-memory HTTP connections and local Chromium. The packaging check exercised the staged files without running Docker.

## Repeat

With Chromium installed, run the following from the server checkout.

```sh
node --test --test-concurrency=1 test/server-releases.test.js test/suite/ui-e2e-server-releases.test.js
```

Expect 26 passes and no skipped browser cases.
