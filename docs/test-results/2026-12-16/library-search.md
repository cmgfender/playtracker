# Library search during reconnect

On 16 December, a simulator recording showed the software keyboard appear briefly and drop in a sample library. A second search worked in a different test. This led to a separate reproducible issue on server libraries. The sample runs locally and does not take this server reconnect path.

## Lost or resurrected searches

A user who entered Hades and immediately came back online could lose the new title or see their previous query. Clearing a query could bring it back. The search saves its URL after 180 ms. The online callback tore down the active input and reconstructed the Library from that older URL.

When search has focus or its text differs from the URL, reconnect now requests results through the input's usual handler. This keeps the same element, selection and text and reuses the usual debounce. An idle library still reloads normally. A signed-out page and an on-device library stay outside the server reconnect path.

The simulator's search hint measured #A9A9A9 against #ECEEF4, about 2.03:1. The search hint now uses the theme's muted text at full opacity, 4.79:1 with the light theme defaults. The Library asks keyboards to leave game titles alone without spell checking or automatic corrections.

## Verification

A Node 26 probe ran the old and new online handlers with nine synthetic combinations of view, runtime, sign-in state, field focus and query. Three server cases replaced the input before the fix. All nine chose the intended path after the fix. In addition, 63 server startup and offline checks and four phone tab tests passed locally.

Three browser tests interrupt the debounce in the same task. Each checks the active field, cursor, Hades result, URL and clearing the search before reconnecting with the keyboard dismissed. Browser tests cannot establish iOS keyboard reliability. The iPhone test should still type the exact title, enter details and return to the filtered list.
