# Sign-in and household checks, December 31

Compared with 1.3.2 using throwaway libraries. No production server was contacted.

- Solo sign-in marked a password invalid on connection failures and left the warning up during correction. Only a rejection of the submitted value now marks the field. Editing clears the warning.
- Setup capped the current server password at 256 characters. It now matches the server limit of 1,024. Personal passwords keep their 256-character limit.
- Private and shared unlock advertised a new password. Both now request an existing password and private unlock identifies the username. Recovery still asks for a new password.
- Switching between recovery and unlock discarded the member and device labels. The two labels follow the current form only. Passwords and recovery codes start empty after switching. Surrounding spaces on pasted recovery codes are removed.

## Verification

Node 26.15.1 passed all 148 tests from `test/phone-*.test.js`, `test/household.test.js` and `test/suite/auth-security.test.js`, including the maximum-length server password through setup and a fresh private unlock. The first compatibility run caught a stale phone test fixture. It now dispatches input and models the real status codes. The test exercises rate limiting and a delayed rejection arriving after the user corrects the password. The local harness used the application with SQLite and in-process HTTP. The private and shared forms also passed DOM checks with synthetic submissions.

The Chromium cases in `test/suite/ui-e2e-household.test.js` and `test/suite/ui-e2e-accessibility.test.js` cover the browser flow. A password manager's own suggestions depend on the browser.
