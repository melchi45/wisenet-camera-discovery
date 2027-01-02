# Recording: design

Requirements: [SRS.md](SRS.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: MPEG-DASH. |
| 1.2 | 2026-12-31 | Youngho Kim | Several cameras. |
| 1.3 | 2026-12-31 | Youngho Kim | Set times; the list of made recordings. |
| 1.4 | 2026-12-31 | Youngho Kim | Events. |
| 1.5 | 2026-12-31 | Youngho Kim | Evidence files. |
| 1.6 | 2026-12-31 | Youngho Kim | A range of Playback. |
| 1.7 | 2026-12-31 | Youngho Kim | The time of the first picture. |
| 1.8 | 2027-01-02 | Youngho Kim | The list of recordings. |
| 1.9 | 2027-01-02 | Youngho Kim | Saving a part. |
| 1.10 | 2027-01-02 | Youngho Kim | Copies with people hidden. |
| 1.11 | 2027-01-02 | Youngho Kim | `pictureEncoder.ts` is split from `hiddenCopy.ts`, for the time-lapse. |

```mermaid
flowchart LR
  P[Player<br/>mediaCallback] -->|samples| R[recorder.ts<br/>which file]
  R --> M[mp4Writer.ts or dashWriter.ts<br/>pieces of the file]
  M -->|bytes, base64| N[Native host<br/>recordingFiles.ts]
  N --> D[(Folder)]
```

| File | Does | DOM |
|---|---|---|
| `src/shared-v2/modules/recording/samples.ts` | Boxes, tracks, the clock of the file, `moof` + `mdat` (`SampleWriter`) | no |
| `src/shared-v2/modules/recording/mp4Writer.ts` | Samples to an MP4 file | no |
| `src/shared-v2/modules/recording/dashWriter.ts` | Samples to MPEG-DASH files | no |
| `src/shared-v2/modules/recording/recorder.ts` | Begins and ends files, the queue to the disk, file names | no |
| `src/shared-v2/modules/recording/eventWatch.ts` | Whether an event asks for recording now; the video from before one | no |
| `src/shared-v2/modules/recording/schedule.ts` | Whether now is a set time, and the next one | no |
| `src/shared-v2/modules/recording/cameraRecording.ts` | One camera: player, `Recorder`, storage in the host | player only |
| `src/shared-v2/modules/recording/multiViewRecording.ts` | Every camera of the multi-camera view | yes |
| `src/shared-v2/modules/recording/recordingControl.ts` | The controls in the Tools tab | yes |
| `src/shared-v2/modules/recording/evidence.ts`, `sha256.ts`, `evidenceControl.ts` | Checks a recording against its evidence file | the last one |
| `src/chrome-extension/native-host/recordingEvidence.ts` | Checksums, signature and key | – |
| `src/chrome-extension/native-host/recordingLibrary.ts` | Lists recordings, and gives their files out on 127.0.0.1 | – |
| `src/shared-v2/modules/recording/recordedFiles.ts` | What the names tell; camera, day, the next one | no |
| `src/shared-v2/modules/recording/dashPlayer.ts` | Plays a folder of `dashWriter.ts` in a `<video>` with Media Source Extensions | yes |
| `src/shared-v2/modules/recording/recordingReader.ts` | The samples of a recording: by the tables of a finished MP4, by the pieces of MPEG-DASH and of a file that was cut off | no |
| `src/shared-v2/modules/recording/savePart.ts` | From the reader into `recorder.ts` | no |
| `src/shared-v2/modules/recording/hideAreas.ts` | What is hidden when, from the boxes of the model and the areas of the user | no |
| `src/shared-v2/modules/recording/videoCodec.ts` | Init segment to decoder configuration, and encoder configuration to init segment | no |
| `src/shared-v2/modules/recording/hiddenCopy.ts` | Decodes, looks for people, changes the pictures | yes |
| `src/shared-v2/modules/recording/pictureEncoder.ts` | Encodes pictures into a recorder; also for the [time-lapse](../time-lapse/DESIGN.md) | yes |
| `src/shared-v2/modules/recording/hidePanel.ts` | Looking through and drawing, over the video | yes |
| `src/shared-v2/modules/recording/recordingsDialog.ts` | The dialog | yes |
| `src/chrome-extension/native-host/recordingFiles.ts` | Opens, appends, finishes | – |

## From the player

`player.mediaCallback` (the player's REQ-PLY-153) gives the init segment and every sample that the player puts into its `SourceBuffer`, with decode time,
duration and whether it is a key frame. The page cuts and packs them anew: the player's own segments begin anywhere, and a file must begin at a key frame.
`'mediaCallback' in player` is false for an older player.

## The file

While it is written:

```
ftyp | free (16 bytes) | moov with mvex | moof mdat | moof mdat | …
```

`finish()` appends a complete `moov` with all tables and writes a 64-bit `mdat` header over the 16 bytes. Then there is:

```
ftyp | mdat (everything that was written, the pieces' own boxes too) | moov
```

- The tables point to the sample data inside the pieces, so nothing is copied. OBS Studio calls this "hybrid MP4".
- The end is synced to the disk before the start is changed, so the file plays at every moment in between.
- One piece per key frame, or per second when key frames are further apart.
- `tkhd`, `hdlr`, `stsd` and the like are the player's own bytes: the writer knows nothing of codecs.
- Sound that begins after the picture gets an empty edit (`elst`), so both stay in step.

## The MPEG-DASH folder

- Video and sound have files of their own, as `isoff-live` wants it; the init files are `ftyp` and `moov` with one track each.
- `SegmentTimeline` gives the exact time of each segment: cameras do not keep to a fixed length. Equal neighbours are one entry (`r`).
- The manifest is `static` with the duration so far. `dynamic` would make a player wait at the live edge, and stay so after a crash.
- It is written last, after the segments that it names, and over the old one, then cut to size.
- `codecs` is read from the sample entry (RFC 6381); the profile from the SPS itself. Here the page has to know the codecs: H.264, H.265, AAC, Opus.

## Several cameras

- `multiViewDialog.ts` keeps the tiles and their streams; `multiViewRecording.ts` has a `CameraRecording` for each. A tile makes a new player whenever its stream starts
  again, so a recording outlives its players: `recordTile()` before `play()`, `releaseTile()` before the player goes away, which finishes the file.
- All of them share one host process; each `Recorder` has its own queue and its own limit of 128 MB waiting.

## The native host

Commands `recordingFolder`, `recordingOpen`, `recordingWrite`, `recordingClose`; answers `recordingDone` or `recordingError`. The Tools tab and the multi-camera view
each have a host process of their own while they record (`NativeHttp`), which ends with the window.

- **Why not the browser's own file access:** it writes to a copy and replaces the file on closing, so a power cut would lose all of it, and appending to a large
  file copies it each time. It also asks for the folder again after each start.
- The name must match `[A-Za-z0-9][A-Za-z0-9._-]*\.mp4` and the folder must be an absolute path. Files are opened with `wx`, so an existing one, or a
  link, is never opened. `recordingClose` can only change bytes that this recording wrote.
- MPEG-DASH: `recordingOpenFolder` makes a new folder, `recordingWriteFile` takes only `manifest.mpd` and `video|audio-(init.mp4|<number>.m4s)`, each new but for the
  manifest that this recording made, and `recordingCloseFolder` forgets it. `more` splits a file over several messages.
- The commands come over native messaging only, not over the local discovery server or MCP.
- `recordingWrite` answers with the free bytes. The page sends the next piece after the answer; more than 128 MB waiting ends the recording.

## Events

- `CameraRecording` gives samples either to the `Recorder` or, while it waits, to a `BeforeBuffer`. With an event the buffer goes to the `Recorder` first, so the file is one stream
  without a gap. The buffer holds the player's own sample data, not copies.
- It keeps whole groups from a key frame on: with a key frame every 10 s that can be 15 s of video.
- The init segment that the player repeats does not empty it; another one does (`Recorder.isKnownInit()`).
- `EventWatch` does not use the popups' `OnvifEventEdgeTracker`: that one leaves events out for 5 s, and does not tell when a state ends.
- The metadata comes over `playerEventHub.ts` for the selected player, and over `setupTilePlayer()` for a tile.

## A range of Playback

- The player's `mediaCallback` works in Playback as in Live, so `CameraRecording` only gets a `PlaybackRange`: it then takes samples of Playback, never splits by time or silence, and
  names the file by the range.
- `startRange()` stops what plays, sets the start and end times again, since STOPPED clears them (window-ui SRS FR-6.9), and plays. `followRange()` ends it: by the `timestamp` event of a
  shown picture, which comes after its samples; by STOPPED that lasts for 1 s, since the player also stops to connect again; or by `getSelectionVersion()`.
- The player's backup mode (`Rate-Control: no`) would be faster, but it gives no samples to `mediaCallback`.

## The time of the first picture

A picture is shown at its decode time plus an offset. The player's decode clock ran about 1 % slow for pictures that come unevenly, and the offset grew with it: 36 s after some 50 minutes, so a file
began with 36 s of nothing ([#183](https://github.com/melchi45/wisenet-camera-discovery/issues/183)). Player 1.1.26 keeps the difference within about 100 ms (its REQ-PLY-155). `SampleWriter` also takes the first picture's offset from all
pictures of a file, so that it begins at 0 exactly, and moves the sound by the same. By more than 0.5 s, from an older player, the sound is not moved: there it was placed by the decode clock.

## Evidence files

- **Why signed:** a checksum beside the video proves nothing, since whoever changes one can change the other. The key is `recording-key.pem` in the host's data folder; the command `recordingKey`
  gives only the public part.
- The host makes the checksums from the finished file on the disk, after the start of the MP4 was written over, and not from what the page sent.
- The signature is over the text of `JSON.stringify(signed)`, in the P1363 form that `crypto.subtle` checks.
- `sha256.ts` exists because `crypto.subtle.digest()` wants the whole file in memory. Measured in Node.js: about 110 MB/s.
- `recordingClose` answers with `evidenceError` and no error: the recording is complete at that point, and an unattended one must not end for this.
- `cleanUpRecordings()` takes an evidence file only when its signature is this PC's and it names the recording.

## Which files may be deleted

Deleting by name pattern could hit a file of the user. So the host keeps a list, `recordings/<day>.jsonl` in its data folder: path, device and file number, and time of each file or
folder that it made. `cleanUpRecordings()` (command `recordingCleanUp`) takes a file only when all of it still fits: same path, same numbers, directly in the asked folder, no link, a
name of our kind.

- **One file a day, only appended to.** Several host processes write at the same time, and none ever rewrites it. A day of which nothing is left is removed, once it is two days old.
- The time is the later one of the list and the last change, so a file that goes on is never old.
- With many MPEG-DASH folders each run looks at every segment for its size; that is why it runs only once an hour.
- A saved range of Playback is opened with `isKept` and does not go into the list.
- The limits come from the page with each call. The host keeps no settings and deletes nothing by itself.

## Not verified

Sound of real cameras, several cameras at once, hours of recording, and network folders ([TC.md](TC.md) has what was tried with real cameras). Whether the browser slows the video of a minimized window enough to lose pictures.

## Playing large files

A native message holds 1 MB, and a `<video>` asks for parts of a file by HTTP ranges. So `recordingLibrary.ts` has a small HTTP server instead of a message for each part: the browser then seeks and buffers by itself. It is
created with the first list, listens on 127.0.0.1 only, and ends with the host process, which the page ends by closing the dialog. What keeps others out: the path has 24 random bytes, compared in constant time; the `Host`
header has to be the address itself (DNS rebinding); only an extension page gets `Access-Control-Allow-Origin`; and a request names a number of the list and a part, never a path. Each file is looked at again when
it is opened, so a link that took its place is refused. The list itself goes the same way, as thousands of entries are more than one message.

## Copies with people hidden (FR-14)

WebCodecs, because a `<video>` that is moved from picture to picture can skip some, and then one without blocks could come into the copy. `picturesOf()` gives every picture once, in the order they are shown; the same function serves the search for people and the copy, so the
times are the same. Both sides wait for each other's events and never for a timer, which a hidden window slows down; a decoder has only a few pictures, so each is closed before the next is asked for.

Between two pictures that were looked at, the area around both places is hidden, not a place computed between them: somebody who turns round is still inside. The preview draws with the same `hide()` and `FoundAreas.at()` as the copy.

The encoder's pictures go through `recorder.ts` like those of a camera. Its sample entry is made in `videoCodec.ts`: `avcC` from the encoder, and for VP9 a `vpcC` from the codec's name.
