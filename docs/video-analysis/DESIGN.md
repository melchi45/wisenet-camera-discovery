# Video analysis: design

Requirements: [SRS.md](SRS.md). **Phases 1, 2 and 4 are built**; parts marked with a later phase are planned.

| Version | Date | Author | Description |
|---|---|---|---|
| 0.1 | 2026-12-31 | Youngho Kim | First draft, for review. |
| 1.0 | 2026-12-31 | Youngho Kim | Phases 0 and 1: measured, WebAssembly only, YOLOX-Nano only. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: tracker, rules, editor. Size of the zip corrected. |
| 1.2 | 2026-12-31 | Youngho Kim | Phase 4. |
| 1.3 | 2027-01-01 | Youngho Kim | Engine, parts, models, WebGPU (FR-8, FR-9). |
| 1.4 | 2027-01-01 | Youngho Kim | `stillParts.ts`, weak boxes. |
| 1.5 | 2027-01-01 | Youngho Kim | FR-10: `people.ts`, `peopleSeen.ts`, `peopleWorker.ts`, `peopleDialog.ts`; `modelFile.ts` for both model rows. |
| 1.6 | 2027-01-02 | Youngho Kim | FR-11: `seenLog.ts` (DOM-free), `seenStore.ts`, `../indexedStore.ts`, which the floor plans use too. |
| 1.7 | 2027-01-02 | Youngho Kim | `analyzeRecording.ts`. |
| 1.8 | 2027-01-02 | Youngho Kim | FR-12: `usual.ts` (DOM-free), `usualStore.ts`, `usualDialog.ts`. |

## Flow

```mermaid
flowchart LR
  P[Player: video or canvas] -->|picture, up to 5/s| S[analysisControl.ts]
  S -->|ImageBitmap| W[analysisWorker.ts<br/>ONNX Runtime Web + model]
  W -->|boxes| O[analysisOverlay.ts]
  W -->|boxes| T[tracker.ts]
  M[ONVIF metadata<br/>phase 3] -->|boxes| T
  T -->|objects with id| R[rules.ts]
  R -->|entries| H[ruleReport.ts:<br/>event history, popup]
```

## Parts

All in `src/shared-v2/modules/analysis/`, except the worker's own bundle.

| File | Does | DOM |
|---|---|---|
| `analysisControl.ts` | Switch, settings, state line; takes the pictures, one at a time | yes |
| `multiViewAnalysis.ts` | The same for the tiles of the multi-camera view | yes |
| `pictureSource.ts` | The `<video>` or `<canvas>` of a player | yes |
| `analysisWorker.ts` | Loads the model, prepares a picture, runs it | worker |
| `detections.ts` | Classes, picture to model input, model output to boxes, overlap filter | no |
| `analysisSettings.ts` | Reads stored settings; the pace | no |
| `analysisOverlay.ts` | Boxes over the video | yes |
| `tracker.ts` | Which box is the object of the picture before | no |
| `rules.ts` | Zones and lines, stored and typed; `RuleWatch` tells which rule is met | no |
| `zoneEditor.ts` | Drawing with the mouse | yes |
| `rulesPanel.ts` | The list in the Tools tab, per camera | yes |
| `ruleReport.ts` | Event history and popup | yes |

The files without DOM get unit tests with made-up boxes: no model is needed to test a rule.

## Taking a picture

- The page gets the player's `<video>` (or `<canvas>`) with `player.querySelector()`, as `fisheyeDewarp.ts` does. **The player needs no change for phases 1 and 2.**
- `createImageBitmap(video)` takes the picture and it goes to the worker without a copy; the worker makes it small. The next one is taken after the answer,
  after as long as the model worked and at least 200 ms after the last (`waitAfter()`). A paused video has the same `currentTime` and is not analyzed again.
- An answer counts only if the player still shows the element that the picture came from. Else the boxes of one camera could show on another.
- Timers are slow in a hidden window, so the analysis pauses there. This is why alerts with the window closed are not planned here.
- The overlay is an SVG in the parent of the `<video>`, which digital zoom moves, with the picture's size as `viewBox`. SVG fits that into its element as
  the player's `object-fit: contain` does, so no position is calculated. It changes no size in `#video-panel`.
- Digital zoom and Dewarp change what is shown, not the `<video>`: the analysis sees the whole picture. Dewarp is only for fisheye cameras, which are not analyzed yet.

## Model and runtime

| | Choice | Why |
|---|---|---|
| Runtime | ONNX Runtime Web 1.31.1 (MIT), WebAssembly build | Runs on every PC |
| Model | YOLOX-Nano, 416×416 (Apache-2.0, 3.7 MB) | The licence fits this project; fast enough without a graphics card |
| Not used | Ultralytics YOLO (v5, v8, 11) | AGPL-3.0 would apply to the extension |

Measured on 2026-12-31 in Chrome, one thread of a 2-core cloud PC, ten pictures of 768×576 from a video of a street with people walking:

| | Time per picture | Added to the zip |
|---|---|---|
| Nano, WebAssembly | 0.09 to 0.23 s (the first 0.18 to 0.40 s) | about 7 MB (released zip: 3 to 10 MB) |
| Tiny, WebAssembly | 0.29 to 0.59 s | 16 MB more; it found fewer people in this video |
| Nano, WebGPU build | not measured, no graphics card there | about 3 MB more than the WebAssembly build |

- **So phase 1 has no WebGPU and no Tiny.** Both can come later without changing the other parts.
- In the picture that was checked by eye, all 7 people and both cars were found, down to 40 pixels high. One video says little about other places.
- **Runtime and model are in the extension's zip, not downloaded.** An extension may not load WebAssembly code from elsewhere, sites are often without internet, and
  FR-6 promises no requests. `scripts/build.js` `buildAnalysis()` checks the model's SHA-256 and copies the licences. The npm package does not get them.
- The manifest already allows WebAssembly (`'wasm-unsafe-eval'`).
- The model wants blue, green, red from 0 to 255, not divided, the picture in the top left corner and grey 114 around it. A wrong order still finds something, only less.
- One thread for WebAssembly. More would need `SharedArrayBuffer`, whose isolation headers could block the cameras' own pages in the window.
- Published accuracy on the COCO test set: Nano 25.8, Tiny 32.8 mAP. Most of those pictures are taken at eye level, so expect less from a camera that looks straight down.

### Engine: model, graphics card, parts

- `analysisEngine.ts` owns the worker for both users. It looks for a card, whether the model is here, starts `worker.js` or `worker-gpu.js` (the same source, built twice by `scripts/build.js`) and falls back to the processor once.
  Automatic skips an adapter that is software (`isFallbackAdapter`): it needed 6 s per picture here.
- `models.ts`: files, sizes and SHA-256, in the origin private file system, which page and worker share. The worker gets the name in its address.
- `gridFor()` (`analysisSettings.ts`) chooses the parts; `partsOf()` and `mergeParts()` (`detections.ts`) make and join them. A box that the inner border of a part cuts is dropped: it is whole in the next part or in the whole picture. Most of a
  smaller box inside a larger one of the same kind is a piece of it.
- The WebGPU runtime is a larger file (`ort-wasm-simd-threaded.asyncify.wasm`, 29 MB, about 7 MB in the zip). It is loaded only with a card.

Measured on 2027-01-01 in the extension, on one thread of a 2-core cloud PC, with nine pictures of a street as one of 2304×1728, confidence 50%:

| | People | Time per picture |
|---|---|---|
| Fast, whole picture (before) | 10 | 0.08 s |
| Fast, 2×2 | 42 | 0.48 s |
| Balanced, 2×2 | 41 | 1.4 s |

- `stillParts.ts` (in the worker, for each camera): the brightness of blocks of 8×8 input pixels against those that the model saw; a change of 7 of 255 in one block counts. A picture in which nothing moved took 11 ms instead of 481.
  In a video of a busy street (768×576, 200 pictures, 2×2) 96% of the parts were still computed, and no box was different.
- The time does not grow with the number of people, but with the parts: a picture with 3 and one with 12 objects took the same.

## Following objects

- `Tracker` pairs boxes and known objects of the same kind, the most alike first: by overlap, else by distance in sizes of the box, so the shape of the
  picture doesn't matter. Car, truck and bus are one kind, since the model changes its mind between them.
- Times are the video's (`currentTime`), so a playback at 4x measures "stays 10 s" in the recording's time. A step back or of more than 5 s starts again.
- The classes that the model looks for are the chosen ones and those that a rule names. "Any chosen object" is only about the chosen ones.
- **The side of a line** is the sign of a cross product. Its sign is the same in parts of the picture and in pixels, so the arrow, which is drawn in
  pixels, always points to the side that the rule means.
- The editor is an SVG with the same `viewBox` as the boxes; `getScreenCTM()` turns a click into a place in the picture, with digital zoom too. It keeps
  its clicks from the player.
- Checked with 200 pictures of the real model (40 s of the street video, 4 to 9 people): 28 ids. 14 of them started in the middle of the picture, where
  someone was hidden for a while; waiting 6 s instead of 3 made it 11.

## Several cameras

- `multiViewAnalysis.ts` keeps for each tile its overlay, tracker and rules, and asks the one worker for the tile whose turn is the longest ago and that has a new picture. A tile that stopped takes no turn.
- **The tracker must not forget an object between two turns.** With nine cameras these can be more than the usual 3 s apart, and each picture would bring "new" objects that enter a zone. So `update()` gets
  a longer time: two and a half turns, as measured for that camera.
- A tile gets a new player when its stream starts again; the state goes with the `<video>` it was made for.
- `pauseForView()` stops the Tools tab's analysis from asking its worker, which stays loaded.

## Who looks alike (FR-10)

- `people.ts` (DOM-free) decides who can be compared and whose picture is next, adds up the vectors of a person and compares them (cosine). The key is the tracker's `Track` object, so nothing has to be told when a tracker starts again.
- `peopleSeen.ts` owns the list and the worker (`analysis/people.js`), which starts with the first picture and ends after a minute without one. One person at a time, at most half of the time, on the processor: about one person a second on
  a 2-core cloud PC beside the analysis itself.
- **The person is cut out of the picture that was analyzed**, not of the video, which has gone on when the boxes are known. `copyForPeople()` makes that copy before the analysis worker takes the picture, only when it can be used;
  `notePeople()` closes it.
- The model takes 128×256 pixels, red, green, blue, normalized as for ImageNet, and gives 768 numbers. Its file with weights in 8-bit blocks (29 MB) gave the same results as the full one (107 MB). The address has the commit, since a changed file
  would not fit the SHA-256; `raw.githubusercontent.com` has only the pointer of Git LFS.
- Colors alone (histograms of the upper and lower half) were as good on one camera in one light. They are not used: another camera changes them first.
- **Training data:** the makers don't name it. The licence of the file allows the use; whether everybody in those pictures agreed can't be told from here.

## Boxes from the camera (phase 3)

The player already draws them from the ONVIF metadata, and the `meta` event brings the XML to the page (`onvifEvents.ts` reads events from it). Phase 3
reads the objects from the same XML into the box type above. Their `ObjectId` replaces the tracker's id. Listening goes through
`subscribePlayerEvent()`: the player keeps one listener per event type. With both sources on, the camera's own boxes win.

## Settings

`localStorage['wisenet-analysis']`: classes, lowest confidence, boxes on or off, model, device, parts, comparing people on or off. `localStorage['wisenet-analysis-rules']`: `{ [address + '/' + channel]: Rule[] }`, as in `rules.ts`.
Points are 0 to 1 of the picture. What does not fit the format is left out when read.

## Phases

| | Contents | Needs |
|---|---|---|
| 0 | Done: measure size and time | – |
| 1 | Done: one camera, boxes, counts, classes and confidence | a check on real cameras |
| 2 | Done: zones, lines, rules, history, popup | a check on real cameras |
| 3 | The camera's own boxes | a camera with AI analytics |
| 4 | Done: several cameras in the multi-camera view | a check on real cameras |

Then MCP: "what did the analysis find" as a read-only tool, text only.

## Open questions

1. Which cameras with AI analytics are there for phase 3?
2. Fisheye cameras: people lie on their side or upside down in the round picture. Analyzing the flat views of Dewarp could solve it.

## When something was seen (FR-11)

`noteSeen()` gets the classes of each analyzed Live picture from both analyses, with what the tracker still follows, so that one missed picture is no break. `SeenLog` has one open entry per camera and class and gives back what has to be written: at the
second sighting, every 10 s, and at the end. So a closed window loses 10 s at most, and a day of a busy camera is a few hundred entries instead of 100000 pictures. Entries are searched by their begin (index `from`); camera, class and time of day are
chosen in the page. `recordingAt()` finds the recording by the name's time and the file's last change, as the host does not open the files; the dialog then sees from the video's length whether the moment is really in it.

`analyzeRecording.ts` moves a `<video>` that is not in the page from second to second and waits for `seeked`, so the speed is that of the model and the decoder and not of playing: 35 s of 640x480 took 2 s here on the processor. It has an engine, a tracker and a
`SeenLog` of its own, whose clock is the start in the file's name plus the place in the video. `replaceSeen()` first deletes what was known of that camera and time, in the same transaction.

## Usual times (FR-12)

| File | Does | DOM |
|---|---|---|
| `usual.ts` | `CountLog` counts tracks and watched time; `UsualTimes` tells what is usual; `judge()` what is not | no |
| `usualStore.ts` | Keeps the numbers, computes what is usual once an hour, tells | yes |
| `usualDialog.ts` | The dialog | yes |

**Statistics, not a network.** ROADMAP F63 wanted a small network trained by `NN_Analysis`, and asked whether simple statistics do as well. Compared on made-up counts of an office door, a shop and a yard (Poisson with busier and quieter days, six runs each), a network with
24 hidden units against the mean below, with the same limits:

| Learned from | Error of what is usual, statistics / network | Wrong messages a week | Hours with three times as many found | One person in an empty hour found |
|---|---|---|---|---|
| 2 weeks | 0.50 / 1.00 | 0.6 / 2.5 | 34% / 39% | 89% / 100% |
| 4 weeks | 0.40 / 0.75 | 0.5 / 1.3 | 29% / 32% | 90% / 99% |
| 8 weeks | 0.32 / 0.55 | 0.3 / 0.8 | 27% / 29% | 89% / 98% |

The network finds a little more because it is wrong more often. It would also need training on each PC for each camera. Three times as many in an hour that usually has three is often chance, so most of those are rightly not told. Real cameras may differ: nothing was compared with them.

- **The mean** of an hour is over the same hour of the same kind of day, with the hours beside it at 15%, divided by the watched time. `judge()` takes a negative binomial, as counts vary more from day to day than by chance alone (`SPREAD`), and tells what is rarer than 0.2%; where hardly
  anybody comes, 5%.
- **An hour is not judged by itself**: it is left out of what is usual for it.
- **Parts:** each window and each recording writes a part of its own for an hour, `<camera> <hour> <group> <source>`. They are added up, count and watched time alike, so one that was looked at twice (Live and its recording) has the same number per hour. A recording that is analyzed again replaces its part.
- Each `Track` is one object of the tracker for as long as it lives, so a `WeakSet` of them tells which were counted, also when a new tracker begins again at 1.
