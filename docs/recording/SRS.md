# Recording: requirements

ROADMAP F41. **Phases 1 and 2 are built**: the live video of the selected player, as MP4 or MPEG-DASH; of phase 3, several cameras at once. The rest is planned. Design: [DESIGN.md](DESIGN.md). Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: FR-5, MPEG-DASH. |
| 1.2 | 2026-12-31 | Youngho Kim | FR-6: the cameras of the multi-camera view. |
| 1.3 | 2026-12-31 | Youngho Kim | FR-1: waiting for a key frame. |
| 1.4 | 2026-12-31 | Youngho Kim | FR-1: known limit with MJPEG. |

## FR-1: Record

- Control panel → **Tools**: folder, format (MP4 at first), minutes per file (1 to 120, 10 at first), **With sound**, **Record**, **Stop**. The settings are kept in this browser.
- Extension only, with the native host, and a player from version 1.1.24.
- **The live video of the player that is selected when Record is pressed**, as the camera sends it: nothing is encoded again. H.264 and H.265.
  MJPEG is saved as the H.264 that the player makes of it; known limit: the file can begin up to a minute late
  ([issue #169](https://github.com/melchi45/wisenet-camera-discovery/issues/169)).
  Playback and instant playback are not recorded.
- Record can be pressed before the video plays. When the video stops, the file is finished after 5 s; when it plays again, a new one begins, also
  for another camera in the same player. This goes on until Stop.
- A line tells time, size and file, that it waits for video or for a key frame, or why it ended. A file begins at a key frame; the camera decides when
  one comes. For MJPEG the player makes them: at once when Record is pressed with a player from version 1.1.25, before that every 60 pictures
  ([issue #169](https://github.com/melchi45/wisenet-camera-discovery/issues/169)).

## FR-2: Files

- Name: `<address>_ch<channel>_<date>-<time>.mp4`, with the PC's time. A number is added when the name is taken.
- A new file begins at the first key frame after the set minutes, when the picture's format changes, and when the camera's clock starts again.
- While it is written, a file plays up to about the last second, also after a power cut or when the window was closed. A finished one is an ordinary MP4
  file, in which every player can seek.
- A missing stretch of up to 5 s stays in the file, with the last picture; a longer one begins a new file.

## FR-3: Sound

- **Off at first**: the law can forbid recording it. In Korea, Article 25(5) of the Personal Information Protection Act forbids it to operators of fixed
  cameras in public places. Without it the file has no sound track.
- With it: AAC as sent, G.711 and G.726 as the AAC that the player makes for playing, Opus as sent. Where the camera sends no sound, silence.

## FR-4: Disk

- Only new files, only in the set folder, which is made when it is missing. Nothing that exists is changed or deleted.
- It ends, with a file that plays, when less than 1 GB is free, or when the disk is slower than the video.
- **Old files are not deleted.** At 4 Mbit/s one hour needs 1.8 GB.

## FR-5: MPEG-DASH

- For playing from a web server. A browser or an ordinary player does not open `manifest.mpd` by a double click, so MP4 is the default; a hint says so.
- Each recording is a new folder, named as an MP4 file would be, with `manifest.mpd`, `video-init.mp4`, `video-00001.m4s` and so on; with sound also
  `audio-…`. FR-1 to FR-4 hold, with "folder" for "file": a new one after the set minutes, on another format, after a break.
- A segment ends at the first key frame after 2 s, so a player can seek to each.
- The manifest is written again with each segment. After a power cut or a closed window the folder plays up to the last segment.
- The folder is a finished recording for a player, also while it is written (`type="static"`): this is not live streaming.

## FR-6: Several cameras

- **Record** in the multi-camera view (2×2 / 3×3) records every camera that it shows, four or nine at most, each to files of its own, with the settings of the Tools
  tab. Without a folder there, the one that the host offers is filled in and used. The line below the buttons shows the folder.
- **Large picture**, off at first and remembered: the streams start again with the camera's largest picture. Otherwise the small one that shows is recorded.
- A red dot marks each camera that is recorded now. The line tells how many of them, time and size.
- Page, choice of cameras and layout are locked meanwhile, since a change would end streams.
- **A camera without a stream is tried again every 30 s**, also one that was down when Record was pressed. Never after a refused login.
- An error of one camera's files does not end the others. Stop, or closing the view, finishes all files; the streams go on after Stop.

## Later phases

3. A schedule, days or GB to keep; with the window open.
4. With the window closed: the native host connects by itself with the saved account.
5. Start on an event or a rule of the video analysis.
