# Recording: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: REC-5, REC-6. |
| 1.2 | 2026-12-31 | Youngho Kim | TC-EXT-17. |
| 1.3 | 2026-12-31 | Youngho Kim | Tests with real cameras. |
| 1.4 | 2026-12-31 | Youngho Kim | REC-7, REC-8. |
| 1.5 | 2026-12-31 | Youngho Kim | REC-9. |
| 1.6 | 2026-12-31 | Youngho Kim | REC-10. |
| 1.7 | 2026-12-31 | Youngho Kim | TC-EXT-18. |
| 1.8 | 2026-12-31 | Youngho Kim | REC-11. |
| 1.9 | 2027-01-01 | Youngho Kim | TC-EXT-21. |
| 1.10 | 2027-01-02 | Youngho Kim | REC-12, REC-13, TC-EXT-28. |
| 1.11 | 2027-01-02 | Youngho Kim | REC-14; TC-EXT-28 extended. |
| 1.12 | 2027-01-02 | Youngho Kim | REC-15 to REC-17, TC-EXT-29. |

| ID | For | Where | Checks |
|---|---|---|---|
| REC-1 | FR-2, FR-3 | `tests/unit/recording.test.js` | The samples come out again, from the pieces while it is written and from the final tables: bytes, times, key frames, offsets, late sound, a gap, no sound |
| REC-2 | FR-1, FR-2, FR-4 | same | Files end at a key frame, at a new session, a new format and a pause; no picture is lost between files; full disk; an error, also one that comes after Stop |
| REC-3 | FR-2 | same | File names, also from an odd address |
| REC-4 | FR-4 | same | The host's file functions: names and folders that are refused, a taken name, changes only within its own bytes |
| REC-5 | FR-5 | same | Segments begin at a key frame and hold every sample; the manifest before and after Stop; `codecs` for H.264, H.265 and AAC |
| REC-6 | FR-4, FR-5 | same | The host's folder functions: a new folder, refused names, no file replaced but the manifest |
| REC-7 | FR-7 | same | Set times: within a day, over midnight, a whole day, the next start |
| REC-8 | FR-8 | same | What is deleted by age and by size, oldest first; what is not: the user's own files, a replaced one, a link, other folders, one just begun, without a limit |
| REC-9 | FR-9 | same | Which events count and for how long; the seconds before one: key frames, sound, size, a clock that was set |
| REC-10 | FR-10 | same | SHA-256 against Node.js's; one changed byte, a shorter file, a missing one, a forged checksum, another key; MPEG-DASH; an existing file; deleting with the recording |
| REC-11 | FR-1 | same | An offset that the player had at the start of the file: none, 90 ms and 35.7 s. The first picture is at 0, the others keep their differences, sound stays with the picture |
| REC-12 | FR-12 | same; a manifest in `tests/extension/fixtures/vp9/` | Names, order, camera, day, the next one; segments of a manifest by time; changed manifests are refused |
| REC-13 | FR-12 | same, `recordingLibrary.ts` | What is listed and what not (other files, links, replaced ones, a folder without manifest); ranges; wrong path, name, host, method and number; a link that came later |
| REC-14 | FR-13 | same | Parts of a finished file, a cut-off one and MPEG-DASH: the same samples, from the key frame that is shown before, with sound at its place; the whole; a part of a part; what is read; stopped; damaged files |
| REC-15 | FR-14 | same | Before, after and between; lost and found again; car and truck; the edge of the picture; whole pixels; drawn areas by time |
| REC-16 | FR-14 | same | The init segment of a camera to a decoder configuration and back; VP9; sound kept or not; an unknown codec |
| REC-17 | FR-14 | same | `_hidden` in names; no recording goes on with a copy, and the search does not find one |
| TC-EXT-16 | FR-1, FR-2, FR-5, FR-7 to FR-10 | `tests/extension/extension.spec.ts` | Record and Stop with the real native host; pictures without a key frame; a window that closes while it records; an MPEG-DASH folder; set times; an old recording is deleted and an own file is not; a motion event with the video before it; an evidence file and its check, also of a changed video |
| TC-EXT-17 | FR-6 | same | Three cameras, one down at first: two recorded, the third after 30 s by itself; locks; one finished file each; large picture and back; closing the view |
| TC-EXT-18 | FR-11 | same | A range with a stand-in player: start and end again after the stop, normal speed, one file in spite of 1 minute per file and a pause, its name, evidence, not in the list; a stream that ends early |
| TC-EXT-21 | FR-1 | same | The host's folder comes between choosing the field and typing: only the typed one is there; left empty, it is offered the next time |
| TC-EXT-28 | FR-12 | same, with made-up VP9 recordings | Camera and day; an MP4 file plays, is moved and goes on with an MPEG-DASH one; evidence unchanged and changed; parts of both, which play and name their origin; read again during a check; a file that is no video; closed, the address is dead |
| TC-EXT-29 | FR-14 | same, the real model | Needs a tick, again after a change; an area drawn by mouse; the recording unchanged; the copy is other there and the same elsewhere at three moments; its length, mark, name and evidence file |

By hand on 2026-12-31: the player's `VideoTagPlayer` fed with H.264, H.265 and AAC from ffmpeg, recorded with and without sound, in several files, with a
recording that never ended, and with late sound. ffmpeg decoded every file without an error; Chrome played the H.264 ones and could seek in them.

MPEG-DASH the same way: ffmpeg decoded every folder without an error, also with H.265 and one that never ended. dash.js 5.3.0 in Chrome played and seeked in
the H.264 ones; that Chrome has no H.265 decoder. The init file's profile fields were set by hand there, because the test had not passed them to the player.

Real cameras on 2026-12-31: Edge Canary on Windows, the built 1.5.17 with player 1.1.24, without sound, recordings of 8 to 75 s. ffmpeg decoded every file and
folder without an error, and each began with a key frame.

| Video | Cameras | Format |
|---|---|---|
| H.264, 1600×1200 to 3840×2160, 15 to 30 fps | PNM-C20000QB, PNM-C32083RVQ, TNM-C2712TDR, TID-A801 and one more | MP4 and MPEG-DASH |
| H.264, 1920×1080 | TID-600R | MP4 |
| H.265, 2592×1944 | PNM-C20000QB | MP4 |
| H.265, 3840×2160 | PNM-C32083RVQ | MPEG-DASH |

- With 1 minute per file, two cameras began a second file at a key frame after the minute.
- A window closed while it recorded (MPEG-DASH) and a browser that was killed (MP4) left recordings that decode up to there.
- MJPEG at 1 fps: good when Record is pressed before Play; pressed while it plays, nothing is saved for up to a minute
  ([issue #169](https://github.com/melchi45/wisenet-camera-discovery/issues/169)).
- TNM-C2712TDR answered its H.265 profile with RTSP 503, so there was no video to record.

Still open, by hand: a range of Playback, evidence files, set times and deleting with a real camera, events of a real camera, a met rule of the video analysis that starts a recording, four and nine cameras at once, sound from a real camera (AAC, G.711), an hour or more, a network folder, a minimized window.

FR-14 by hand on 2027-01-02, with the built extension and the real model: a street picture with four people as VP9, as H.264 with B-pictures, and as H.264 with AAC sound. All three gave copies that ffmpeg decodes, with all pictures and the sound in its place. In the VP9 one the model
found all four people, in the H.264 one not the one who is cut off by the edge of the picture: that one had to be drawn.
