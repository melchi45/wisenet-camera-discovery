# Event alerts with the window closed: design

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | First version (ROADMAP F12). |
| 1.1 | 2027-01-02 | Youngho Kim | The login moved to `cameraSession.ts`, shared with the time-lapse. |

| Part | What it does |
|---|---|
| `src/chrome-extension/native-host/eventWatch.ts` | Asks the cameras, tells what begins |
| `src/chrome-extension/native-host/cameraSession.ts` | Digest with a saved account; also for the [time-lapse](../time-lapse/DESIGN.md) |
| `src/chrome-extension/background.ts`, "Event alerts" | Setting, accounts and addresses to the host; notifications |
| `src/shared-v2/modules/eventAlertSettings.ts` | The section in the Settings dashboard |

- **Request:** `GET /stw-cgi/eventstatus.cgi?msubmenu=eventstatus&action=check`, answered with lines such as `Channel.0.MotionDetection=True`. `action=monitordiff` keeps one connection open and would miss less, but its format
  differs more between projects; polling needs nothing but the lines.
- **Names:** the parts after the channel. From a number on they are details (`VideoAnalytics.DefinedArea.1.Entering`), and all of them count for `VideoAnalytics`.
- **Digest:** a challenge is used again with a higher count, so that a round is one request. A 401 leads to one attempt with a new challenge; if that is refused too, the watch of this camera ends.
- **Commands:** `eventWatchSet` with the whole list; the host keeps the watches that did not change. Messages `cameraEvent` and `eventWatchState`. Nothing is sent to a host while no camera is chosen, as an older one does not know it.
- **Storage:** `eventAlerts` in `chrome.storage.local`; `eventAlertStates` in `chrome.storage.session`, for the settings. `background.ts` marks a refused or locked account in the page's `savedAccounts` / `lockedAccounts`.
- The host does not log these requests: there would be 20 a minute per camera.
