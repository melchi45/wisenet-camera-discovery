# Video analysis: requirements

ROADMAP F40. **Phases 1, 2 and 4 are built**: one camera, boxes and counts, zones, lines and rules; and the cameras of the multi-camera view. The rest is planned. Design: [DESIGN.md](DESIGN.md).
Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 0.1 | 2026-12-31 | Youngho Kim | First draft, for review. |
| 1.0 | 2026-12-31 | Youngho Kim | Phase 1. After the measurement the processor does the work, without the graphics card. The switch stays on while no video plays. |
| 1.1 | 2026-12-31 | Youngho Kim | Phase 2: zones, lines, rules, history. A zone or line has one rule. Kept by address and channel. No desktop notification: the analysis only runs while the window can be seen. |
| 1.2 | 2026-12-31 | Youngho Kim | Phase 4: FR-7, the cameras of the multi-camera view. |
| 1.3 | 2027-01-01 | Youngho Kim | FR-8 and FR-9: choice of the model, the graphics card, parts (ROADMAP F57, F58, F59). FR-5, FR-6 follow. |
| 1.4 | 2027-01-01 | Youngho Kim | FR-6: results for AI apps, off at first (ROADMAP F61). |
| 1.5 | 2027-01-01 | Youngho Kim | FR-9: what stands still is not looked at again. FR-3: weak boxes go on with a known object. |
| 1.6 | 2027-01-01 | Youngho Kim | FR-10: who looks alike on another camera, off at first (ROADMAP F60). FR-2 and FR-6 follow: until now comparing people between cameras was ruled out. |
| 1.7 | 2027-01-02 | Youngho Kim | FR-11: search for when something was seen, off at first (ROADMAP F49). FR-6 follows. |
| 1.8 | 2027-01-02 | Youngho Kim | FR-11: recordings can be analyzed for the search. |
| 1.9 | 2027-01-02 | Youngho Kim | FR-12: what is usual at an hour, and what is not (ROADMAP F63). FR-6 follows. |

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
- **No face recognition, no number plate reading, no telling who a person is.** People are compared between cameras only with FR-10, which is off at first.

## FR-3: Zones, lines and rules

- **Draw a zone** (3 to 12 corners) or **Draw a line** (2 points) in the Tools tab, with clicks on the video. Double-click or Enter finishes, Esc
  cancels. The points can also be typed, in percent of the picture.
- Each has a name, one rule and what it is about: any chosen object, vehicles, or one class. At most 20 per camera, kept in this browser by the
  camera's address and channel. Two rules for one place need two zones.
- For a zone: **enters**, **stays this many seconds**, **more objects than**. For a line: **crosses**, in either direction, or only with or against the
  arrow that is drawn at the line.
- The bottom middle of the box counts: that is where a person stands.
- **Enters** is told for what comes in, and for what is first seen inside. What is there when the analysis starts did not enter (first 2 s).
- The same object is told again by the same rule after 10 s at the earliest, **stays** once per stay, **more objects than** again only after it was over.
- A box that the model is less sure of (60% of the lowest confidence) goes on with an object that is known, such as someone half behind another, and begins none.
- One wrong box is no object: it must be found in two pictures. An object that is hidden for more than 3 s is a new one afterwards, so **a person
  behind a tree can be told twice**. A jump in the video or another camera starts again.

## FR-4: Results

- A met rule gives an entry in the event history (window-ui SRS FR-12.13), with its search and CSV: time, camera, "Analysis: Gate", rule, class, confidence.
  The time is the camera's, or the PC's clock when the player tells none.
- With the popups of ONVIF events switched on (⚙️ Settings), also a popup over the video, for as long as set there. The topic filter does not apply.
- Zones and lines are drawn over the video with the boxes, and with them switched off.
- Current count per class below the switch (phase 1).

## FR-5: Load on the PC

- At most 5 pictures a second, 10 with a graphics card, one at a time. A picture that comes while one is analyzed is left out, not queued.
- The model works at most half of the time, so at most about half of one processor core is used. A slow PC analyzes fewer pictures.

## FR-6: Privacy

- Pictures are analyzed on this PC only. Nothing is sent anywhere. Nothing is downloaded, except a model of FR-8 or FR-10 when the user clicks **Download**.
- With **Let AI apps read the results of the video analysis** on (off at first), counts, boxes and met rules go to the AI app and its provider, as text: [`docs/mcp-server.md`](../mcp-server.md#what-the-video-analysis-sees).
- With FR-11 on, it is kept when people were where, as times and numbers, without pictures and without telling anyone apart. So are the numbers of each hour (FR-12), for 90 days.
- No picture is saved. With FR-10 on, small pictures of people stay in the memory of the window for at most an hour. An entry has text only. (Recording on a met rule has its own switch: [`docs/recording/`](../recording/SRS.md) FR-9.)
- A text below the switch says this, that objects can be missed, and that watching people may need a notice or consent.

## FR-7: Several cameras (phase 4)

- **Analyze video** in the multi-camera view (2×2 / 3×3), off each time the view opens. Boxes, zones and lines show in every tile; the line below the buttons has the pictures per second and the counts of all
  cameras together, and the last met rule with its camera.
- Classes, confidence, boxes and the zones of each camera are those of the Tools tab. A zone is drawn there, on channel 1 of that camera.
- **The cameras take turns** with one model, which works at most half of the time (FR-5): about 5 pictures a second for all of them. With four cameras each gets about one a second, with nine about one in two
  seconds, less on a slow PC. **So someone who walks through a zone or over a line quickly can be missed**; *stays* and *more objects than* suit it best.
- A met rule goes into the event history with the camera's address. There is no popup: the view covers it. With recording *only on events* in the view it starts that camera's recording.
- The analysis of the Tools tab waits meanwhile. Closing the view ends the one in the view.
- A fisheye camera is not recognized here, and little is found in its picture.

## FR-8: Choice of the model

- ⚙️ Settings → **Video analysis** → **Model**: **Fast** (YOLOX-Nano, in the extension, at first), **Balanced** (YOLOX-Tiny, 20 MB), **Accurate** (YOLOX-S, 36 MB).
- The two others come once from the makers' release page on github.com, on a click, or **from a file** for a PC without internet. Only these files are taken, known by their SHA-256. They stay in the extension's own storage until
  **Delete from this PC**. Until one is here, Fast is used and the Tools tab says so.
- A change starts a running analysis again. The settings hold for the Tools tab and the multi-camera view.

## FR-9: Graphics card, and parts for small and many objects

- **Compute with**: **Automatic** (the graphics card when there is a real one), **Graphics card**, **Processor**. The card is used through the browser (WebGPU): NVIDIA, AMD and Intel, without CUDA. If it fails, the processor goes on and
  the Tools tab says why.
- **Small and many objects**: **Automatic**, **Whole picture only**, **2×2**, **3×2** parts. Each part is looked at as large as the whole picture was, besides the whole one. The parts share a strip; an object in two of them is told once.
- Automatic takes as many parts as fit into 0.2 s for one picture, by the time that the model really needs, in the multi-camera view for all cameras together; none for a picture that is hardly made smaller.
- A part of the picture where nothing has changed since the model looked at it keeps its result, for 5 s at most. **This helps where little goes on; on a busy street every part changes, and only the graphics card makes it faster.**
- A line in the Tools tab tells what computes, the model, the parts and the time of the last picture.
- **Not measured on a real graphics card yet.** Tried with one made of software: it finds the same as the processor.

## FR-10: Who looks alike on another camera

- ⚙️ Settings → **Video analysis** → **Suggest the same person on other cameras**, off at first. A text says what is compared, how long it is kept, and that comparing people can need a notice, consent or another legal ground.
- Its model (YoutuReID of the OpenCV Model Zoo, Apache 2.0, 29 MB) is downloaded on a click or taken from a file, as in FR-8. Without it nobody is compared.
- While on, each person that is followed in the Tools tab or the multi-camera view is compared by clothes and shape: up to 5 pictures, at least a second apart, when the person can be seen whole, is at least 64 pixels high and not behind
  somebody. **No faces.**
- **People seen…** in both places opens the people of the last hour, newest first, with a small picture, camera and time; the list can be limited to one camera. Choosing one shows up to 6 people of *other* cameras who are at least 50% alike,
  the most alike first. **It only suggests; the user decides.** No rule, popup, entry in the history or AI app uses it.
- Kept in the memory of the window only: an hour after somebody was last seen, at most 300 people, until **Forget all**, until it is switched off, or until the window closes. Never in the browser's storage, and never sent.
- Someone who was hidden for a while is there twice. Uniforms, other clothes, other light and a view from above make it wrong. What the analysis took for a person is listed too.
- **Not measured with two real cameras.** In 40 s of a street video with 24 tracks, the start and the end of a walk were compared, 5 pictures each, with everybody who was in the picture at the same time: in 83% the same person was the
  most alike, in all of them among the first three. That is one camera in one light; two cameras are harder.

## FR-11: Search for when something was seen

- **Keep for the search** in the Tools tab: Off (at first), 7, 30 or 90 days. While it is on, the analysis of **Live**, also in the multi-camera view, keeps one entry for each visit: camera, class, from, to, how many at once at most, and the
  zones and lines whose rule was met. A break of more than 15 seconds begins another visit. What was seen once only is left out: it is often a mistake of the model. Playback is not kept, as its time is another one.
- **Search…** there, and **Show** in **Tools → Recordings…** ([`docs/recording/`](../recording/SRS.md) FR-12), list the visits by class or all, by camera, day (without one the last 7 days) and time of day, also over midnight. A visit counts when it
  was there at any moment of that time. Newest first, 500 rows at most.
- **Play** opens the recording of that camera and moment, 3 seconds earlier. Without one the row says **Not recorded**. Of several that fit, one that was recorded live goes before a part that was cut out later.
- **Analyze** on a recording, or **Analyze for the search** for all that the list shows, looks at one picture of each second of it, with the classes, confidence, model and zones of the Tools tab, and keeps the visits in place of what was known of that
  camera and time. So recordings that were made without the analysis can be searched too, also with **Keep for the search** off. Recordings that are done are left out the next time, as well as one that is still being recorded; **Analyze again** does one once more.
  The video need not play or be visible, and the analysis of Live waits meanwhile. **Stop**, or closing the dialog, keeps what was seen until then. A recording that can't be played here can't be analyzed; the line names it, and the others go on.
- **It finds only what the analysis saw**, live with the window open and visible, and not what it missed. At one picture a second a person who runs through the picture or over a line can be missed.
- Kept in this browser only (IndexedDB `wisenet-seen`), by the PC's clock. Entries older than the chosen days are deleted once an hour while it is on, and when the window opens, also those of old recordings. **Off** keeps no more; what there is stays until **Forget all** in the list, which leaves the recordings.

## FR-12: Usual times

- While **Keep for the search** (FR-11) is on, the analysis of **Live**, also in the multi-camera view, counts people and vehicles (car, motorcycle, bus, truck) for each hour and camera: each followed object once. Analyzed recordings count too. It also
  keeps **how long it watched**, so that an hour without anybody is not taken for one that nobody looked at. What is not looked for (FR-2) is not counted, not even as 0.
- **Usual times…** in the Tools tab shows for a camera what is usual in each hour, for Monday to Friday and for Saturday and Sunday. An hour is known when it was watched for half of it on at least 4 days of its kind; before that it has "–".
- Below the camera are the hours of the last 7 days that were not as usual, with the number and what is usual. **Search…** opens FR-11 for that hour.
- **Tell when an hour is unusual** there (off at first): an entry in the event history, and a popup when those of ONVIF events are on. "More" is told as soon as there are more than usual for the whole hour, so one person where there is never anybody is told at once; "fewer" when
  the hour is over. Once for each camera, hour and kind.
- **It doesn't know why**: public holidays count as ordinary days, and after the analysis got another model, confidence, zoom or place the old numbers are not right any more. **Forget all** in the search begins anew. Somebody who leaves the picture and comes back counts twice, usually and today.
- Only numbers, in this browser (IndexedDB `wisenet-counts`), for 90 days: longer than the search may be set to, as a week is not enough to know what is usual. **Off** counts no more; **Forget all** deletes them.
- It tells numbers, not what people do: nobody is judged by how they walk or look.

## Not planned

Training a model in the extension, a cloud service, and analysis with the window closed (it needs decoding in the native host).

## Accepted when

1. On a test video with known objects, phase 1 finds at least 80% of the people that are taller than a tenth of the picture.
2. One 1080p camera plays for 30 minutes with analysis on, with no more dropped pictures than without, and memory does not keep growing.
3. The network log shows no request that the analysis made.
4. Off costs nothing: neither the model nor its runtime is loaded.

3 and 4 are tested (TC.md). **1 and 2 are still open**: they need real cameras and a longer run.
