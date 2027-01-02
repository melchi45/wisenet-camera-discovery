# Time-lapse: design

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-02 | Youngho Kim | First version (ROADMAP F55). |

| Part | What it does |
|---|---|
| `src/chrome-extension/native-host/timeLapse.ts` | Takes the pictures and writes them; lists them and finds their files |
| `src/chrome-extension/native-host/cameraSession.ts` | Digest with a saved account, for this and `eventWatch.ts` |
| `src/chrome-extension/native-host/recordingLibrary.ts` | Gives the pictures out over HTTP, as it does recordings |
| `src/chrome-extension/background.ts`, "Time-lapse" | Setting, accounts and addresses to the host |
| `src/shared-v2/modules/timeLapse/timeLapseDialog.ts` | The dialog |
| `src/shared-v2/modules/timeLapse/pictures.ts` | Which pictures go into a video. DOM-free |
| `src/shared-v2/modules/timeLapse/timeLapseVideo.ts` | Draws and encodes them |
| `src/shared-v2/modules/recording/pictureEncoder.ts` | WebCodecs to a `Recorder`, for this and copies with people hidden |

- **Pictures first, the video later.** A video that grows by one picture at a time would need the window or an encoder in the host, could not join what came before a restart, and would fix speed and days before anybody saw it. JPEG files survive all that, and other programs read them.
- **The host takes them**, as with event alerts: a service worker has no camera access to `https://` devices with their own certificates and is ended when idle; its open port to the host keeps both alive.
- **A file is complete or not there:** written as `….part` and renamed.
- **One rule for accounts:** `CameraSession` answers 'refused' after one attempt with a new challenge, and both users end. Event alerts and time-lapse of the same camera can each make that one attempt at the same moment: two in all. Then `background.ts` marks the account, and neither gets it again.
- **Commands:** `timeLapseSet` with the whole list and the setting; a camera that did not change goes on without an extra picture. Message `timeLapseState`, with `at` for each picture. `timeLapseList` answers with the lapses and an address: below it `<id>/<day>` has the names of the pictures,
  `<id>/<day>/<name>` one of them. Only names of the program's own form are given out.
- **Storage:** `timeLapse` in `chrome.storage.local`; `timeLapseStates` in `chrome.storage.session`.
- **Init segment:** `newInit()` in `videoCodec.ts`, as there is no camera's to take over.
- **Speed:** a day of one picture a minute (1440 in 1920x1080) became a video of 58 s in 25 s on the build machine, without a graphics card.
