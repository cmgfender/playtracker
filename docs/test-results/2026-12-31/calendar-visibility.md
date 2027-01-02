# Calendar visibility · 1.3.3 review

## Failure and correction

A phone could copy a hidden game to Calendar if the hidden games list ended before that title. A second problem worked the other way. Hidden sessions could fill a page before the phone had a chance to look for visible sessions.

With a disposable library sorted by title, 5,001 hidden titles and one public title, the old query returned only 5,000 hidden IDs. Both the hidden session at the end of the alphabet and the public session looked eligible. The new request returns only the public session. The two legacy responses needed about 1.7 MB here. The filtered page needed less than 1 KB.

GET /api/v1/sessions?visible_only=true applies visibility before totals, the page limit and the cursor. The response echoes the flag so a phone can detect an older server. Existing history requests continue to include hidden games by default. The companion phone change checks for a complete hidden list before reconciling Calendar on an older server.

## Checks

All seven calendar route tests passed on Node 26.15.1. The new test first failed with three sessions and 36 minutes where the two public sessions had 23 minutes. It checks existing defaults, hidden and excluded entries, paging by cursor and offset, title and ID filters, edits to visibility, empty results and counts.

The phone reader accepted only the public session from the filtered page and declined to reconcile from the partial legacy page. The page script made one request when visibility was confirmed and used the older lookup only when needed. These were synthetic HTTP and native data tests. No device calendar was accessed.
