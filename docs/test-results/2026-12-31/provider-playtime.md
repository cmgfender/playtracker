# Playtime checks for the four console and PC services

December 31, 2026 · revision for #798 · synthetic accounts and libraries

| Service | What failed | What the check now requires |
| --- | --- | --- |
| Nintendo | Repeated daily subtotals turned 30 minutes into 70. Several rows for one date consumed several days when filling a gap. | Keep the highest daily total per title and console type. Combine the two generations once for that date. Ignore impossible dates and malformed minutes. |
| Xbox | A nested stat lost its game's identity. A differently capitalized player field let a second player's stat count for the first person. | Use the enclosing Hero title only when the child agrees. Reject conflicting player fields on the group or stat. Leave unresolved titles for an individual read. |
| Steam | An invalid two-week reading looked like a zero and could move play outside the recent fortnight. Invalid per-device figures reached the library. | Keep an omitted counter or an explicit zero as zero. An invalid reading supplies no date bound. Preserve valid lifetime playtime. |
| PlayStation | A malformed duration could return a non-number. An overlapping page could supply the correct time and still be ignored. | Leave unreadable times unknown. Use one valid duration per title, including an explicit zero, without adding duplicate lifetime totals. |

Eight regression cases in `test/provider-playtime-inputs.test.js` cover these inputs. Each failure was reproduced before its correction. The final run on Node 26.15.1 passed 998 checks in 74 suites with no skips or cancellations, with fixture traffic carried by in-memory HTTP. The selection includes provider parsing, account sync, gap placement and simulated timing. No provider credentials, account requests or live library writes were used.

The checks can be repeated in a checkout with `node --test test/provider-playtime-inputs.test.js`. The normal repository checks run the wider suites. These results do not verify provider availability or a real household account.
