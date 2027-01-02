# Year in review · Cover and fallback checks

On January 2 the demo's leader was Astro Bot with no cover. Both themes waited for the decorative cover glow and timed out. The card intentionally omits the glow when no cover exists.

The new test saves two manual games in different past years. One uses an image served by the test instance and the other has no cover. Both have a 90-minute session on January 2. Both themes check the actual title. The artwork case checks that the glow uses the right image and stays clipped to the card. The fallback case checks for the placeholder and gradient.

The old demo selection reproduced and the two new year responses matched in UTC, New York, Kolkata, Kiritimati and Honolulu. The local image was readable in all five. Syntax and lint passed. All four rendered checks [passed in Chromium](https://github.com/cmgfender/playtracker/actions/runs/53309036192/job/165091794694).

## Returning to Library on a 320px phone

The same run exposed a separate timing issue in the PS2 draft test. During back navigation, the outgoing page kept a copy of the Library total for the gesture. Looking for the same text anywhere found two matching nodes. Both assertions now require the exact total inside the current view. A matching total on a previous page cannot satisfy the test.
