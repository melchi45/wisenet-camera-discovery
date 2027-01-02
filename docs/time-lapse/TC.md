# Time-lapse: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F55). |

| ID | Requirement | Where | What |
|---|---|---|---|
| TL-1 | FR-1, FR-2 | `tests/unit/time-lapse.test.js` | Time of day, also over midnight; whole intervals |
| TL-2 | FR-2, FR-3 | same | One file for each picture by camera, channel and day; the channel in the request; no new start for the same setting; listing, and only files of its own form |
| TL-3 | FR-2 | same | Refused: two requests, never again; no JPEG; outside the time of day nothing is asked |
| TL-4 | FR-1, FR-2 | same | An outage; a folder that is none |
| TL-5 | FR-3 | same | The picture in the middle; pictures a day; the init segment |
| TC-EXT-30 | FR-1 to FR-3 | `tests/extension/` | Fake camera with Digest and the real native host: choose it and close the window, pictures go on; a video of two other days with one broken picture and one of another shape; it is in the list of recordings and plays |

By hand on 2027-01-02: 1440 pictures, see "Speed" in [DESIGN.md](DESIGN.md); ffprobe finds 1440 pictures of H.264 at 25 per second. Open: everything under "Not verified" in [SRS.md](SRS.md), and Windows.
