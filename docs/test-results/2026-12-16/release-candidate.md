# Release candidate for the server and iPhone

16 December 2026. The combined server candidate includes playtracker #185 through #218. The previous published server and this branch share base 3024ce7. No app-store action is taken by this pull request.

* The last server application change is 7971f2d. All 3,891 ordinary checks passed on Node 26, including all four delayed-start cases and the three reconnect searches. The container-only ownership test could not start in run 49902149891. Docker Hub reported too many failed logins (HTTP 429). The same test had passed in the previous candidate after a rejected login (401) and an isolated Docker client retry.
* Use a fresh Docker client configuration from the start, for testing the image and publishing it. Public base images require no account. GHCR still uses the existing scoped login in the publication job. Keep the Docker Hub host, public base tag, required container check, branch filters, permissions and publication targets unchanged. No retry on a rate limit.
* The Mac run on iPhone 20817ca with 90edec1 confirmed both switch cancellation paths and immediate retry of offline logout. One sample game search lost keyboard input. See the iPhone follow-up for the separate simulator check. The reconnect patch addresses a server page losing the last edits to a search during a network change.
* A pull request run must pass the ordinary tests, the container-only test and lint. The image is built for publication only from the merged branch. Verify both tags and the merged revision before recommending the Unraid update.
