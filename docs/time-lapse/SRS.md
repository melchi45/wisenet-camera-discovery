# Time-lapse: requirements

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F55). |

Extension only. Design: [DESIGN.md](DESIGN.md), tests: [TC.md](TC.md).

## FR-1: Setting

- **Time-lapse…** in the Tools tab: on or off (off by default), one picture every 10 s to 1 h (10 min), the time of day (the whole day), the folder (that of the recordings at first), and the cameras, up to 16, each with one channel.
- A camera can be chosen when it has a [saved account](../saved-accounts/SRS.md). Beside it is when its last picture came, or why there is none: no answer, gives no picture, login refused, locked, not found yet, waiting for the time of day, disk full.
- The dialog says how many pictures a day come from each camera.

## FR-2: Pictures

- While the browser runs and automatic discovery is on. **No window is needed.** While the PC sleeps there are none.
- One at once when it is switched on, then at whole intervals of the PC's clock (12:00, 12:10, …), so that they fit together after a restart.
- `timelapse_<MAC address>_ch<channel>/<day>/<time>.jpg` in the folder, as the camera gives them: also when its address changes, they stay together. Another browser that takes the same picture writes none twice.
- A camera without an answer is asked again after a minute. An answer that is no JPEG picture is not kept.
- **This program never deletes them**, and takes no more when less than 1 GB is free.
- Accounts as for [event alerts](../event-alerts/SRS.md#fr-4-accounts): Digest only, and a refused one is never tried again.

## FR-3: Video

- The list shows the time-lapses in the folder, with their days and the number of pictures, also of cameras that are not there any more.
- **Make a video…**: first and last day, all pictures or the one in the middle of each 1 min to 1 day (of a day, the one nearest to noon), 5 to 50 pictures per second, date and time in the picture or not. The length is shown before.
- It is an MP4 file in the same folder, H.264 or, where the browser has no encoder for it, VP9, in the size of the first picture; others are fitted into it. Pictures that can't be read are left out and counted.
- Its name ends in `_timelapse`, and it is in the list of recordings. The search and the analysis leave it out: its seconds are not those of the clock. It has no evidence file.
- Stopped, or the dialog closed, it ends with the pictures that it has by then.

## Not verified

No real camera was asked. `video.cgi?msubmenu=snapshot&action=view` is what the device check uses; **`&Channel=` from 0, for channels after the first, was tried with no device**. To check: NVRs, cameras with several lenses, the largest rate at which a camera gives pictures, and whether an
account without administrator rights may ask.

People in the pictures are personal data as in a recording: see [the law in docs/recording/](../recording/SRS.md).
