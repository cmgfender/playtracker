# Home Assistant connections and statistics

Checked the server at c8733d5 against the [1.0.0 integration](https://github.com/cmgfender/vestigo-homeassistant/tree/196b7409bc4cfa9f76a6ebf570f3b4304c103e9a). Used synthetic libraries and simulated webhook replies. No running Home Assistant installation or live account was involved.

| Scenario | What happened | Fix or outcome |
| --- | --- | --- |
| A notification was pending while an old key was removed and a replacement paired | A second delete removed the new connection if its number was reused | Revoke once and complete removal synchronously. |
| Disconnect during a slow webhook success or failure | The key and destination stayed active until the reply | Forget the destination immediately. Discard late results and retry state. |
| Reconnect queued across a disconnect | The server accepted a request from the removed connection | Check that the original pairing still holds after waiting. |
| Last device removed before registering a webhook | The next pairing inherited permission to change the library | Reset the switch when the last pairing ends. |
| Minute split evenly at midnight | The daily export and weekly total counted two minutes | Round running totals. Apply the requested start date after rounding. |
| Impossible dates and missing calendar bounds | Dates rolled into another month or returned a misleading empty result | Require real local days and check both ends. |
| Blank or nonnumeric rating with a status change | The rating could become zero and the status changed too | Refuse the whole edit. Zero and 8.5 remain valid. |
| 21 active games | Integration 1.0 accepts at most 20 per snapshot | Limit only the integration list. The complete list remains available in Vestigo. |
| Mixed manual and scheduled accounts | Per-account overrides were respected | Added coverage. |

Nine of the ten added cases failed before their fixes. The Node 26.15.1 pass ran 748 checks with no skips, covering reporting, settings, accounts, sessions, charts and timers. A further 189 checks passed after combining the server changes with the overlapping files in #594, #596, #602, #604 and #610. These counts overlap. Local HTTP tests used in-memory streams.

The integration's timer buttons currently send no timer ID. An untargeted command still operates on the current timer. Identifying an older timer requires the client to send its ID.
