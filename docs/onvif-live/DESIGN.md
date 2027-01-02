# Live video of other vendors' cameras: design

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F52). |

| Part | What it does |
|---|---|
| `src/chrome-extension/native-host/onvifMedia.ts` | Signs in over ONVIF, reads profiles and RTSP addresses |
| `src/chrome-extension/native-host/rtspRelay.ts` | One RTSP connection: login, tracks, keeping the session |
| `src/common/scripts/nativeWebSocketTransport.ts`, `createRtspTransportFactory()` | The player's transport over the host's `rtspOpen` |
| `src/shared-v2/modules/onvifLiveDialog.ts` | The window, with a player of its own |

**The player is not changed.** It speaks RTSP over the WebSocket of a Wisenet camera, in the order OPTIONS, DESCRIBE, SETUP, PLAY. The relay takes each request, makes its own one for the camera and answers in the form that the player knows:

- **Addresses:** the player asks for an address of its own (`rtsp://<ip>/0/live/media.smp`). The relay asks for the one of `GetStreamUri`. It numbers the tracks `trackID=0`, `1` and keeps which address each has (RFC 2326 C.1.1, also behind a query, as `…?channel=1/trackID=3`).
- **Description:** rewritten with one video and one audio track that the player can decode. The player stops at a codec that it doesn't know, compares names by case, and needs an `a=rtpmap` also for JPEG, PCMU and PCMA. In `a=fmtp` it reads a value up to the next space, so the relay puts one behind each `;`.
- **Login:** the relay answers the Digest challenge (MD5, SHA-256) for the addresses that it really asks for. The player gets no 401 and no account.
- **Keeping the session:** the player's `GET_PARAMETER` every 10 s becomes `OPTIONS` where the camera doesn't offer it.
- **Packets** go through as they are, whole frames only, several in one message.

**ONVIF:** `GetSystemDateAndTime` first, without an account: the token has a time in it, and a camera with a wrong clock would refuse it. `GetServices`, else `GetCapabilities`. Media2 before Media1, as only Media2 tells H.265. XML is read with expressions by element name without prefix; only text and a few attributes are needed.

**Messages:** `onvifProfiles` answers with `profiles` or `problem`. `rtspOpen` is used like `wsOpen`, with the same `wsSend`, `wsClose`, `wsMessage`; its `wsError` has a `problem`. Both take private addresses only, as the other proxies of the host.

After a problem the window stops its player at once: the player connects again by itself, which would try a refused account again.
