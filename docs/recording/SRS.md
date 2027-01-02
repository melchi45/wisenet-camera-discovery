# Recording: requirements

ROADMAP F41. **Phases 1 and 2 are built**: the live video of the selected player, as MP4 or MPEG-DASH. Phases 3 and 5 too: several cameras at once, set times, deleting old recordings, only on events. Phase 4 is open. Design: [DESIGN.md](DESIGN.md). Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: FR-5, MPEG-DASH. |
| 1.2 | 2026-12-31 | Youngho Kim | FR-6: the cameras of the multi-camera view. |
| 1.3 | 2026-12-31 | Youngho Kim | FR-1: waiting for a key frame. |
| 1.4 | 2026-12-31 | Youngho Kim | FR-1: known limit with MJPEG. |
| 1.5 | 2026-12-31 | Youngho Kim | FR-7, FR-8: set times, deleting old recordings. Phase 3 is complete. |
| 1.6 | 2026-12-31 | Youngho Kim | FR-9: only on events. |
| 1.7 | 2026-12-31 | Youngho Kim | FR-10: evidence files (ROADMAP F31). |
| 1.8 | 2026-12-31 | Youngho Kim | FR-11: a range of Playback (ROADMAP F7). |
| 1.9 | 2026-12-31 | Youngho Kim | FR-9: rules of the analysis in the multi-camera view. |
| 1.10 | 2027-01-01 | Youngho Kim | FR-1: the offered folder does not get into one that is being typed. |
| 1.11 | 2027-01-02 | Youngho Kim | FR-12: the list of recordings (ROADMAP F46). |
| 1.12 | 2027-01-02 | Youngho Kim | FR-13: saving a part of a recording. |
| 1.13 | 2027-01-02 | Youngho Kim | FR-12: **Show**, for what the video analysis saw. |
| 1.14 | 2027-01-02 | Youngho Kim | FR-14: a copy with people hidden (ROADMAP F50). |

## FR-1: Record

- Control panel → **Tools**: folder, format (MP4 at first), minutes per file (1 to 120, 10 at first), **With sound**, **Record**, **Stop**. The settings are kept in this browser.
  An empty folder field gets the one that the host offers, but not while the field has the focus: what is typed would be added to it.
- Extension only, with the native host, and a player from version 1.1.24.
- **The live video of the player that is selected when Record is pressed**, as the camera sends it: nothing is encoded again. H.264 and H.265.
  MJPEG is saved as the H.264 that the player makes of it.
  Playback is saved with FR-11 only; instant playback is not recorded.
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

- Only new files, only in the set folder, which is made when it is missing. Nothing that exists is changed, and nothing is deleted but by FR-8.
- It ends, with a file that plays, when less than 1 GB is free, or when the disk is slower than the video.
- Old files are deleted only when that is set (FR-8). At 4 Mbit/s one hour needs 1.8 GB.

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

## FR-7: Set times

- **Only at set times**: start, end and the days on which the period begins, in the PC's time. An end that is not after the start is on the next day; the same time twice is a whole day.
- It works for the Tools tab and the multi-camera view. **Record has to be pressed, and the window stays open**; the video plays on in between, only nothing is saved.
  The line tells when the next recording begins.
- A file ends at the end of the period, and one begins at the first key frame after its start.
- At least one day has to be chosen.

## FR-8: Deleting old recordings

- **Off at first.** *Delete after days* and *Keep at most GB*, each empty for no limit. By size, the oldest go first. Deleted for good, not to the recycle bin.
- At the start of a recording and every hour while it goes on. A line tells how many were deleted.
- **Only recordings that this program made, directly in the set folder**, and that are in its own list, which begins with version 1.5.19. Older recordings, files that the user
  put there, a file that took the place of a recording, links, and files in other folders are never deleted. A folder of MPEG-DASH stays when it has anything else in it.
- What was written to in the last 10 minutes stays: it may still be going on.
- On a drive without file numbers (some network drives) nothing is listed, and so nothing is deleted.

## FR-9: Only on events

- **Only on events** with *Seconds after the event* (5 to 600, 30 at first). Record has to be pressed; the line says that it waits for an event. It can be combined with set times.
- What counts: an **ONVIF event of the camera** that the topic filter of ⚙️ Settings lets pass (empty: every one), also with the popups switched off; and a met
  **rule of the video analysis**, which needs the analysis switched on, in the view for the view, and the window visible.
- **At least the 5 seconds before the event are saved too**, back to a key frame, as far as they fit into 64 MB.
- A state such as motion counts from when it begins until it ends, plus the set seconds. When the camera never says that it ended, for 5 minutes after its last message. A state
  that was on before Record was pressed does not count.
- Another event meanwhile makes the same file longer. A file's name has the time of the event, not of the seconds before it.
- In the multi-camera view each camera follows its own events.

## FR-10: Evidence files

- **Evidence file**, off at first: each finished recording gets `<name>.evidence.json`, beside an MP4 file and in the folder of MPEG-DASH. It has the size and SHA-256 of every file of the
  recording, and what is known about it: address, channel, name, model, serial number, MAC, firmware, start and end by the PC's clock, the camera's time of the last picture, seconds,
  format, whether with sound, and the program's version. In the multi-camera view model, serial number and firmware are not known.
- It is signed with a key that is made on this PC once and never leaves the native host (ECDSA P-256).
- **Check a recording…** in the Tools tab: choose the recording and its evidence file together. The line says whether every file is unchanged, which one was changed or is missing, whether the
  evidence file itself was changed, and whether this PC signed it; else it shows the key's fingerprint, to be compared with the PC that recorded. Files are read in the page and sent nowhere.
- A recording that was cut off (power cut, closed window) has none. When it cannot be written, the recording stays and goes on, and the line says why.
- **What it does not prove:** that the picture is true, or that the PC's clock was right. Whoever controls the PC that recorded can sign something else. It shows that a file is the one that
  this PC recorded. Whether a court accepts it is not for this program to say.
- FR-8 deletes an evidence file together with its recording.

## FR-11: A range of Playback

- **Save playback range** in the Tools tab: with Playback on and a start and an end time chosen in the timeline (Has End Time), the range is played once from its start and saved as one
  recording, whatever *Minutes per file* says. Format, folder, sound and evidence file are those of the Tools tab.
- **At normal speed**, so ten minutes take ten minutes: at higher speeds a camera leaves pictures out. The window stays open.
- The file is named after the time of the recorded video, by the camera's clock as the timeline shows it. The evidence file has the range too.
- It ends at the end time, when the camera ends the stream, with Stop, or when another time or speed is chosen meanwhile. What came until then is saved. When the camera ends the
  stream, the last second or two can be missing.
- Where the camera has no recording within the range, the file goes on without a gap: its length is that of the video, not of the range. When the player has to start the stream or its clock
  again, a second file begins (`-2`).
- Set times and events do not apply. **It is not in the list of FR-8, so it is never deleted as an old recording.**
- Cameras only, as Playback itself (window-ui SRS FR-6.1). The backup (window-ui SRS FR-9) stays as it is: an AVI file that the browser downloads.

## FR-12: The list of recordings

- **Recordings…** in the Tools tab lists, newest first, the recordings that this program made, wherever they are, and those in the folder of the Tools tab that are named as it names them, by camera and day. It reads
  only: nothing is changed or deleted. 500 rows are drawn at once; camera and day choose among the rest, 10000 at most.
- The camera's name is the one that the list of devices has for the address now. The time is that of the file's name: the PC's, or the camera's for FR-11.
- **Play** shows the video in the dialog, with its sound, and can be moved to any place, also in files of several GB and in MPEG-DASH. At the end the next recording of the same camera plays. One that is being recorded plays
  as far as it was when it began. H.265 needs a browser and graphics card that decode it; else the line says that it can't be played here.
- **Show** lists instead when the video analysis saw something, and plays the recording there: [`docs/video-analysis/`](../video-analysis/SRS.md) FR-11.
- **Check evidence file**, where there is one, does what FR-10's check does, without choosing files.
- **How the files get to the page**: the native host gives them out over HTTP on 127.0.0.1, at a free port, below a path with 192 random bits, and only while the dialog is open. Only listed recordings, their parts and
  evidence files can be asked for; links, other files and other host names are refused. No other web page can read them.

## FR-13: Saving a part

- While a recording of FR-12 is open: **Part: from here** and **To here** take the place where the video is, **Save this part** writes a new MP4 file into the folder of the Tools tab, or else beside the recording.
- The pictures and the sound are those of the recording, not encoded again. So the part begins at the last key frame at or before the chosen place, usually up to a second or two earlier.
- It works for MP4, also a file that was cut off by a power failure, and for MPEG-DASH; only what is needed is read. The video can go on meanwhile, also another one. **Stop**, or closing the dialog, ends the file with what came until then.
- It is named as a recording that began at that time. Like FR-11 it is not in the list of FR-8, so it is never deleted as an old recording.
- With **Evidence file** in the Tools tab, the part gets its own, which names the recording it was cut from and the chosen times. It proves the part; the recording's own evidence file is not changed.

## FR-14: A copy with people hidden

- For a part as in FR-13, **Hide people…** makes a copy to pass on. The recording and its evidence file stay as they are.
- **First the analysis looks for people** and vehicles in five pictures of each second, with the model of the Tools tab but a lower confidence (30%, and what it is less sure of). A person is hidden 15% beyond the box, from a second before to a second
  after the model saw them, and through a gap of up to 3 seconds. Hidden means 7 blocks along the longer side, so that a head is about one; they can't be undone as a blur can.
- **Then the user looks through it**: the video shows what will be hidden. **Add an area** draws more, for the whole part, from this moment on, or for 2 seconds before and after it; **Remove the last area** takes one back. **Hide vehicles too** is for number plates. **Save the copy** needs the tick
  that the whole part was looked through and nobody shows; each change takes the tick away.
- **The analysis misses people**, and somebody can be known by clothes, a car, the place or the time. The dialog says so. Nothing here makes a copy anonymous by itself.
- **Without sound** unless **Keep the sound** is ticked: voices are not changed.
- The copy is encoded again, as H.264 or, where the browser has no encoder for it, VP9, in the same size. It begins exactly at the chosen place. Each picture has **People hidden** in its lower left corner, and the file's name ends in `_hidden`, by which the list shows
  it as such. With **Evidence file**, its own one says what was changed and which recording it was cut from.
- A copy is not taken for the recording of a moment in the search, and not analyzed with the others.
- H.265 needs a browser that decodes it; else the line says so. In full screen the video shows without what will be hidden.

## Later phases

4. With the window closed: the native host connects by itself with the saved account.
