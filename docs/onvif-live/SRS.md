# Live video of other vendors' cameras: requirements

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F52). |

Extension only. Design: [DESIGN.md](DESIGN.md), tests: [TC.md](TC.md). How the cameras are found: window-ui SRS FR-2.19.

## FR-1: Opening

- A camera with the **ONVIF** mark in the discovery list has a button for its live video beside the one for its web page. It opens a window of its own. Nothing is asked of the camera before **Sign in and play**.
- The page's player, its controls, the video analysis and recording are for Wisenet cameras and do not take part.

## FR-2: Signing in

- User name and password are typed for each opening and forgotten when the window closes. They can't be saved: ONVIF discovery tells no MAC address, by which [saved accounts](../saved-accounts/SRS.md) are kept.
- **A wrong account is tried once** over ONVIF (twice where the camera wants HTTP Digest instead of its token), and once over RTSP. It is never repeated by itself, as cameras lock accounts.
- **The password is never sent as it is.** A camera that takes only Basic gets nothing, and the window says so.
- The account and every request go to the address that answered the discovery. An address inside an answer gives the port and path only.

## FR-3: Video

- The camera's streams are listed with name, lens (where there are several), codec, size and pictures per second. The first plays at once; another one plays when it is chosen. **Play** and **Stop**.
- H.264, H.265 (where the browser can), JPEG; sound as G.711, G.726 or AAC, off until **Sound** is pressed.
- When there is no picture within 20 seconds, or the camera ends the connection, the window says why: refused, no answer, no such stream, no video that can be played.
- The video is not encrypted. The window says so.

## Not planned

Playback, PTZ, settings and events of other vendors' cameras, speaking to them, RTSP over TLS or HTTP, multicast.

## Not verified

**No real camera was tried.** The relay was checked with the RTSP server of GStreamer and with one that was written from the standards for the tests; ONVIF with the latter only. To check: cameras of several vendors, H.265, several lenses, a stream for hours, Windows.
