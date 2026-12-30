# Video analysis: requirements

ROADMAP F40. **Phase 1 is built** (FR-1, FR-2, FR-5, FR-6): one camera, boxes and counts. The rest is planned. Design: [DESIGN.md](DESIGN.md).
Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 0.1 | 2026-12-31 | Youngho Kim | First draft, for review. |
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. After the measurement the processor does the work, without the graphics card. The switch stays on while no video plays. |

The installer window connects to a camera and tells what is in its picture: people, vehicles, animals, bags. The user draws zones and
lines, and gets an entry and a notice when a rule is met.

## Two sources

| | On this PC | From the camera |
|---|---|---|
| Works with | every camera that plays | cameras with their own AI analytics |
| Who computes | the PC's processor, in a thread of its own | the camera |
| Comes as | boxes from a model in the extension | ONVIF metadata in the stream |
| Phase | 1 | 3 |

Rules, results and settings are the same for both.

## FR-1: Start and stop

- A checkbox **Analyze video** in the Control panel's Tools tab, off at every start. Settings (classes, confidence, boxes) are kept.
- It analyzes the selected player while that plays or is paused, in Live and Playback. Without a picture it waits: the boxes go away at once and
  come back with the next video, also of another camera. A hidden window pauses it.
- Off ends the worker, which frees the model's memory. Off at the start, neither the model nor its runtime is loaded.
- A line tells the state: loading, waiting, "4.9 pictures/s · Person 7, Car 2", or the error.
- Extension only. The web demo and the example server don't show it.
- A camera with a fisheye lens is not analyzed yet; the line says so.

## FR-2: What is detected

- Person, bicycle, car, motorcycle, bus, truck, dog, cat, backpack, handbag, suitcase. The user chooses which; person and the vehicles at first.
- A lowest confidence of 30, 50 or 70%, 50% at first.
- Boxes with name and confidence over the video, also with digital zoom. They can be switched off without stopping the analysis.
- **No face recognition, no number plate reading, no telling who a person is, and no comparing of people between cameras.**

## FR-3: Zones and rules (phase 2)

- A **zone** is a polygon of 3 to 12 points, a **line** has two points and a direction. Drawn on the video with the mouse; points can be typed too.
- Kept per camera (MAC address and channel), in parts of the picture, so another profile or window size keeps them.
- Rules, each with its classes: **enters a zone**, **stays longer than** N seconds, **more than** N in a zone, **crosses a line**.
- The bottom middle of the box counts, not its center: that is where a person stands.
- A rule reports once per object, and again only after a pause (10 s at first).

## FR-4: Results

- One entry per met rule: time, camera, rule, class, confidence. The time is the camera's picture time, so an entry of Playback is found again.
- Entries go into the existing event history (window-ui SRS FR-12) and toasts, marked **Analysis**, and into its CSV.
- Current count per class below the switch (phase 1).
- Desktop notification: phase 2, off at first, with the settings of FR-12.14.

## FR-5: Load on the PC

- At most 5 pictures a second, one at a time. A picture that comes while one is analyzed is left out, not queued.
- The model works at most half of the time, so at most about half of one processor core is used. A slow PC analyzes fewer pictures.

## FR-6: Privacy

- Pictures are analyzed on this PC only. Nothing is sent anywhere, and nothing is downloaded.
- No picture is saved. An entry has text only. (Recording on an entry is ROADMAP F41, with its own switch.)
- A text below the switch says this, that objects can be missed, and that watching people may need a notice or consent.

## FR-7: Several cameras (phase 4)

- The tiles of the multi-camera view share one model and take turns. The rate per camera is what is left.

## Not planned

Training a model in the extension, a cloud service, and analysis with the window closed (it needs decoding in the native host).

## Accepted when

1. On a test video with known objects, phase 1 finds at least 80% of the people that are taller than a tenth of the picture.
2. One 1080p camera plays for 30 minutes with analysis on, with no more dropped pictures than without, and memory does not keep growing.
3. The network log shows no request that the analysis made.
4. Off costs nothing: neither the model nor its runtime is loaded.

3 and 4 are tested (TC.md). **1 and 2 are still open**: they need real cameras and a longer run.
