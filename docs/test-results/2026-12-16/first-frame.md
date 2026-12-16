# Feedback during startup

16 December 2026, following playtracker #216

One simulator screenshot in the 757-test run (testLocalCancelSwitchBeforeChoosingServer, on-this-iphone) showed only the light page background between the system bars. The test went on to interact with the library and passed. A sample of one frame does not measure how long this lasted or distinguish a delayed paint from a delayed response.

The initial page left the app container empty while sign-in and preferences were pending. It now shows a centered “Opening Vestigo…” status in the page theme. Reduced Motion keeps the ring still. The first normal render replaces the status, including on sign-in and error paths. The text is generated from the accessible name so that the iPhone's plain-text watchdog can still recognize a page whose JavaScript never starts. No delay, extra request or change to which library is available.

* Node 26.15.0, server-start and offline-browser locally, 63 passed with zero skips.
* Four Chromium cases hold a request open on purpose. They inspect the initial status and require the library, password form or retry path after release. The retry must reach the library. They exercise both themes and both motion settings.
* The original iPhone run is evidence of the observation only. It used the earlier page. Confirm the changed page on iOS before treating visual continuity as verified there.

## CI verification

Two Linux runners for run 49900049192 received HTTP 401 from auth.docker.io when loading the public node:26-alpine base image. This stopped the job before npm test. Move the required unpublished container check after the browser suite and retry that build once with an empty temporary Docker configuration only for this registry authentication error. The ownership assertion remains mandatory. Publishing and its credentials are untouched.

The workflow parsed as YAML. A local simulated CLI checked six paths, normal success, registry authentication error with successful and failed retries, Dockerfile failure, another host's 401 and a 429. Only the two matching errors retried, and an unsuccessful retry failed the check.
