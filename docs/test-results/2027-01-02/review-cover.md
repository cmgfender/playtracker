# Year in review · Cover and fallback checks

On January 2 the demo's leader was Astro Bot with no cover. Both themes waited for the decorative cover glow and timed out. The card intentionally omits the glow when no cover exists.

The new test saves two manual games in different past years. One uses an image served by the test instance and the other has no cover. Both have a 90-minute session on January 2. Both themes check the actual title. The artwork case checks that the glow uses the right image and stays clipped to the card. The fallback case checks for the placeholder and gradient.

The old demo selection reproduced and the two new year responses matched in UTC, New York, Kolkata, Kiritimati and Honolulu. The local image was readable in all five. Syntax and lint passed. The four rendered checks require Chromium in CI.
