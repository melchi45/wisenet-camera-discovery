# Recording: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: REC-5, REC-6. |
| 1.2 | 2026-12-31 | Youngho Kim | TC-EXT-17. |
| 1.3 | 2026-12-31 | Youngho Kim | REC-7, REC-8. |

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
| TC-EXT-16 | FR-1, FR-2, FR-5, FR-7, FR-8 | `tests/extension/extension.spec.ts` | Record and Stop with the real native host; pictures without a key frame; a window that closes while it records; an MPEG-DASH folder; set times; an old recording is deleted and an own file is not |
| TC-EXT-17 | FR-6 | same | Three cameras, one down at first: two recorded, the third after 30 s by itself; locks; one finished file each; large picture and back; closing the view |

By hand on 2026-12-31: the player's `VideoTagPlayer` fed with H.264, H.265 and AAC from ffmpeg, recorded with and without sound, in several files, with a
recording that never ended, and with late sound. ffmpeg decoded every file without an error; Chrome played the H.264 ones and could seek in them.

MPEG-DASH the same way: ffmpeg decoded every folder without an error, also with H.265 and one that never ended. dash.js 5.3.0 in Chrome played and seeked in
the H.264 ones; that Chrome has no H.265 decoder. The init file's profile fields were set by hand there, because the test had not passed them to the player.

Still open, by hand: real cameras (H.264, H.265, G.711), four and nine at once, an hour or more, Windows, a network folder, a minimized window.
