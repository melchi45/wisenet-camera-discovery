# Recording: requirements

ROADMAP F41. **Phase 1 is built**: the live video of the selected player, as MP4. The rest is planned. Design: [DESIGN.md](DESIGN.md). Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |

## FR-1: Record

- Control panel → **Tools**: folder, minutes per file (1 to 120, 10 at first), **With sound**, **Record**, **Stop**. The settings are kept in this browser.
- Extension only, with the native host, and a player from version 1.1.24.
- **The live video of the player that is selected when Record is pressed**, as the camera sends it: nothing is encoded again. H.264 and H.265.
  Playback and instant playback are not recorded.
- Record can be pressed before the video plays. When the video stops, the file is finished after 5 s; when it plays again, a new one begins, also
  for another camera in the same player. This goes on until Stop.
- A line tells time, size and file, that it waits for video, or why it ended.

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

## Later phases

2. MPEG-DASH: `init.mp4`, `.m4s` pieces and a `manifest.mpd`.
3. Several cameras, a schedule, days or GB to keep; with the window open.
4. With the window closed: the native host connects by itself with the saved account.
5. Start on an event or a rule of the video analysis.
