# Event alerts with the window closed: requirements

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | First version (ROADMAP F12). |
| 1.1 | 2027-01-02 | Youngho Kim | The chosen cameras can also be watched for a webhook (window-ui SRS FR-12.18), without notifications. |

Extension only. Design: [DESIGN.md](DESIGN.md), tests: [TC.md](TC.md).

## FR-1: Setting

- **Event alerts** in the Settings dashboard: on or off (off by default), **Also motion detection** (on), and the cameras, up to 16.
- A camera can be chosen when it has a [saved account](../saved-accounts/SRS.md). Beside it is what happens: watching, no answer, does not tell events, login refused, locked, not found yet.

## FR-2: What is told

- An event that begins: motion, person, vehicle and alarm input in the browser's language, any other with the camera's own name for it, with time and channel.
- Not told: what was already on when the watch starts, outputs, and the state of the system (`SystemEvent`).
- One desktop notification per camera; a new one takes the place of its last. The same event of the same channel at most once a minute. A click opens the window.
- With **Messages to another program** on ([window-ui SRS](../window-ui/SRS.md) FR-12.18) each begin is also sent there, whether the notifications are on or off.
- The events are not kept: the event history of the page has only what the page saw.

## FR-3: When

- While the browser runs and automatic discovery is on. No window is needed.
- Every 3 seconds. **An event that is on for less than that can be missed.**
- A camera without an answer is asked again after 30 seconds and searched once a minute; it is found at a new address.

## FR-4: Accounts

- The password stays in the native host: the browser gives it the encrypted text only.
- Digest only. A device that asks for Basic, which sends the password itself, is not signed in to.
- **A refused account is not tried again**, here or by the page, until a new one is saved. A locked device (490) is left alone until the browser starts again.
- As with every use of a saved account, a device is known by the MAC address that it tells in the discovery. A false device in the network could answer for it and record a Digest login. Choose strong passwords.

## Not verified

No real camera was asked. The request and the names `MotionDetection`, `ObjectDetection.Person` and `AlarmInput` come from public projects that use SUNAPI, some of them not tested with a camera either. To check: the names of
each model, how long an event stays on, whether an account without administrator rights may ask, and NVRs.
