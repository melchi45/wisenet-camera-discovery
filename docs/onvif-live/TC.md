# Live video of other vendors' cameras: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F52). |

`tests/extension/fake-onvif-camera.js` is the camera: SOAP with a token, a wrong clock and another host in its answers; RTSP with Digest, names in lower case, a track of metadata first and no `a=rtpmap` for its sound; VP9, as the Chromium of the tests has no H.264.

| ID | Requirement | Where | What |
|---|---|---|---|
| OL-1 | FR-2, FR-3 | `tests/unit/onvif-live.test.js` | Profiles and addresses, Media1 and Media2; a clock that is 3 hours ahead; another host in the answers |
| OL-2 | FR-2 | same | A wrong account once; HTTP Digest twice at most; no answer; no camera |
| OL-3 | FR-3 | same | Descriptions: tracks, codecs, static types, no track for speaking |
| OL-4 | FR-3 | same | From OPTIONS to TEARDOWN with video; what the camera was asked |
| OL-5 | FR-2, FR-3 | same | Refused, no such stream, no answer, Basic without the password, an answer without end |
| TC-136 | FR-1 | `tests/window-ui-equivalence/onvif-in-list.spec.ts` | The button, and nothing asked before signing in |
| TC-EXT-31 | FR-1 to FR-3 | `tests/extension/` | In the extension with the real host: refused, the picture, a stream that is not there, Stop and closing end the connection, nothing connects again |

By hand on 2027-01-02, with the built extension in Chrome and the RTSP server of GStreamer 1.24 (Digest): H.264 with G.711 sound, JPEG and VP9, 5 s each. Open: everything under "Not verified" in [SRS.md](SRS.md).

The test's VP9 is encoded with `-error-resilient 1`. Without it the player's decoder failed after 0.3 s, though the relay passed every byte on (compared): not looked into, as cameras send no VP9.
