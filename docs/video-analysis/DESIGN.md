# Video analysis: design

Requirements: [SRS.md](SRS.md). **Planned, nothing is built yet.**

| Version | Date | Author | Description |
|---|---|---|---|
| 0.1 | 2026-12-31 | Youngho Kim | First draft, for review. |

## Flow

```mermaid
flowchart LR
  P[Player: video or canvas] -->|picture, 5/s| S[frameSource.ts]
  S -->|ImageBitmap| W[analysisWorker.ts<br/>ONNX Runtime Web + model]
  W -->|boxes| T[tracker.ts]
  M[ONVIF metadata<br/>phase 3] -->|boxes| T
  T -->|objects with id| R[rules.ts]
  T --> O[analysisOverlay.ts]
  R -->|entries| H[Event history, toast,<br/>notification]
```

## Parts

All in `src/shared-v2/modules/analysis/`, except the worker's own bundle.

| File | Does | DOM |
|---|---|---|
| `frameSource.ts` | Takes pictures from the player at the wanted rate, one at a time | yes |
| `analysisWorker.ts` | Loads the model, prepares a picture, runs it, turns the output into boxes | worker |
| `detections.ts` | Box type, class list, overlap filter (NMS), letterbox to picture and back | no |
| `tracker.ts` | Gives an object the same id from picture to picture (overlap, then distance) | no |
| `rules.ts` | Zones, lines, the four rules, the pause | no |
| `zones.ts` | Reads and writes zones per camera, checks what was stored | no |
| `analysisOverlay.ts`, `zoneEditor.ts` | Boxes and drawing on a canvas over the video | yes |
| `analysisControl.ts` | Switch, state line, settings, wiring | yes |

The files without DOM get unit tests with made-up boxes: no model is needed to test a rule.

## Taking a picture

- The page gets the player's `<video>` (or `<canvas>`) with `player.querySelector()`, as `fisheyeDewarp.ts` does. **The player needs no change for phases 1 and 2.**
- `requestVideoFrameCallback()` tells a new picture; `createImageBitmap(video, { resizeWidth, resizeHeight })` makes it small on the way, and it goes to
  the worker without a copy. A `<canvas>` has no such callback: a timer there.
- The callback stops while the window is hidden, so the analysis stops too. The state line says so. This is why alerts with the window closed are not planned here.
- Digital zoom and Dewarp change what is shown, not the `<video>`: the analysis sees the whole picture. The overlay is hidden while Dewarp is on.

## Model and runtime

| | Choice | Why |
|---|---|---|
| Runtime | ONNX Runtime Web (MIT) | Runs on WebGPU and, without it, WebAssembly |
| Model | YOLOX-Nano first (Apache-2.0, 3.5 MB); YOLOX-Tiny (20 MB) as "more exact", if Nano is too weak | The licence fits this project |
| Not used | Ultralytics YOLO (v5, v8, 11) | AGPL-3.0 would apply to the extension |

- **Both are in the extension's zip, not downloaded.** Chrome's rules forbid loading WebAssembly code from elsewhere, sites are often without internet, and FR-6
  promises no requests. The zip has about 3 MB today; phase 1 measures the new size.
- The manifest already allows WebAssembly (`'wasm-unsafe-eval'`). `minimum_chrome_version` 116 is above WebGPU's 113.
- One thread for WebAssembly. More would need `SharedArrayBuffer`, whose isolation headers could block the cameras' own pages in the window.
- The model file's SHA-256 is checked in the build. Its licence and source go into the zip.
- Published accuracy on the COCO test set: Nano 25.8, Tiny 32.8 mAP. Those pictures are taken at eye level; **a camera on a ceiling will do worse**.

## Boxes from the camera (phase 3)

The player already draws them from the ONVIF metadata, and the `meta` event brings the XML to the page (`onvifEvents.ts` reads events from it). Phase 3
reads the objects from the same XML into the box type above. Their `ObjectId` replaces the tracker's id. Listening goes through
`subscribePlayerEvent()`: the player keeps one listener per event type. With both sources on, the camera's own boxes win.

## Settings

`localStorage['wisenet-analysis']`: classes, sensitivity, boxes on or off, rate. `localStorage['wisenet-analysis-zones']`: `{ [MAC + '/' + channel]: { zones, lines, rules } }`.
Points are 0 to 1 of the picture. What does not fit the format is left out when read.

## Phases

| | Contents | Needs |
|---|---|---|
| 0 | Measure: size of the zip, time per picture on WebGPU and WebAssembly, dropped pictures | a PC with a graphics card |
| 1 | One camera, boxes, counts, classes and sensitivity | – |
| 2 | Zones, lines, rules, history, notification | – |
| 3 | The camera's own boxes | a camera with AI analytics |
| 4 | Multi-camera view | – |

Then MCP: "what did the analysis find" as a read-only tool, text only.

## Tests

- Unit: overlap filter, letterbox, tracker, each rule, stored zones that are damaged.
- Page: a stand-in worker that answers with fixed boxes; the switch, the overlay's position, the history entry, everything freed after Stop.
- Extension: the real model on one picture with a known result, so that a changed runtime or model is noticed.
- By hand: accuracy and load on real cameras.

## Open questions

1. Is a zip that is larger by the runtime and the model acceptable? The alternative is a second zip with analysis.
2. Which cameras with AI analytics are there for phase 3?
3. Fisheye cameras: people lie on their side or upside down in the round picture. Phase 1 marks them as not supported.
