# Recording: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |

| ID | For | Where | Checks |
|---|---|---|---|
| REC-1 | FR-2, FR-3 | `tests/unit/recording.test.js` | The samples come out again, from the pieces while it is written and from the final tables: bytes, times, key frames, offsets, late sound, a gap, no sound |
| REC-2 | FR-1, FR-2, FR-4 | same | Files end at a key frame, at a new session, a new format and a pause; no picture is lost between files; full disk; an error, also one that comes after Stop |
| REC-3 | FR-2 | same | File names, also from an odd address |
| REC-4 | FR-4 | same | The host's file functions: names and folders that are refused, a taken name, changes only within its own bytes |
| TC-EXT-16 | FR-1, FR-2 | `tests/extension/extension.spec.ts` | Record and Stop with the real native host; a window that closes while it records |

By hand on 2026-12-31: the player's `VideoTagPlayer` fed with H.264, H.265 and AAC from ffmpeg, recorded with and without sound, in several files, with a
recording that never ended, and with late sound. ffmpeg decoded every file without an error; Chrome played the H.264 ones and could seek in them.

Still open, by hand: real cameras (H.264, H.265, G.711), an hour or more, Windows, a network folder, a minimized window.
