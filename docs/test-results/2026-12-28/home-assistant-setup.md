# Home Assistant setup and recovery

| What went wrong | What changed |
| --- | --- |
| Entering a TV code under Home Assistant could pair the TV. The reverse also worked. | Both forms identify their intended device. A mismatch keeps the code pending and points to the correct screen. Older clients can still send just the code. |
| An approved code looked connected before the integration made its first request. | Settings shows “Code accepted” and a way to check again. A successful request confirms the connection. |
| A second pairing link opened without a code field. | The form opens with the supplied code. Additional connections keep the existing change permission. Settings explains who receives live updates and what Disconnect removes. |
| A working connection could hide a failed live update. | The list and pane show the delay and the pane offers a retry. |
| An overnight console prompt looked like it went backwards in time. Unanswered questions could have a count but no buttons after unpairing. | Show both dates and the duration, and keep outstanding questions accessible to the owner. |

The wrong-screen test failed before the change and passed afterward. All 14 Home Assistant API tests passed on this branch. A local rendering exercise checked 15 combinations of connection, permission, notification and play state. Nine failed on main and all passed after the change. Another 260 checks passed with the server and parallel polling changes together. These checks overlap and used disposable data and in-memory HTTP.

The browser coverage includes pairing on a phone and a computer, a mistaken code followed by a second connection, an overnight session and a failed live update followed by a retry. The local rendering checks do not exercise Chromium or a physical device.
