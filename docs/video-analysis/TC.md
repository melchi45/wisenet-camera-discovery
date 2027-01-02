# Video analysis: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | First version, phase 1. |
| 1.1 | 2026-12-31 | Youngho Kim | VA-5 to VA-8, phase 2. |
| 1.2 | 2026-12-31 | Youngho Kim | VA-9, phase 4. |
| 1.3 | 2027-01-01 | Youngho Kim | VA-10 to VA-12, TC-EXT-22. |
| 1.4 | 2027-01-01 | Youngho Kim | TC-EXT-22 also shares the results; `tests/unit/mcp-server.test.js` has the tool. |
| 1.5 | 2027-01-01 | Youngho Kim | VA-13, VA-14; TC-EXT-22 has a picture that stands still. |
| 1.6 | 2027-01-01 | Youngho Kim | VA-15, VA-16, TC-EXT-23. |
| 1.7 | 2027-01-02 | Youngho Kim | VA-17, VA-18; TC-EXT-28 plays from a found entry. |
| 1.8 | 2027-01-02 | Youngho Kim | VA-19. |
| 1.9 | 2027-01-02 | Youngho Kim | VA-20, VA-21. |

| ID | For | Where | Checks |
|---|---|---|---|
| VA-1 | FR-2 | `tests/unit/video-analysis.test.js` | Fit of the picture, order of the colours, boxes from made-up model output, overlap filter, limits of the picture, counts |
| VA-2 | FR-1, FR-5 | same | Damaged settings; the pace |
| VA-3 | FR-1, FR-2 | `tests/window-ui-equivalence/video-analysis.spec.ts`, a stand-in worker | Position of a box, classes and confidence in the request, no second picture while one is analyzed, boxes gone after a stop, a late answer for another video, an error, off ends the worker |
| VA-4 | FR-1 | same | Not shown outside the extension |
| VA-5 | FR-3 | `tests/unit/video-analysis.test.js` | An object keeps its id when others are near, when it is hidden for a moment, and as car or truck; not after a long time |
| VA-6 | FR-3 | same | Each rule: once per object, at the start, at an edge, one wrong box, classes, seconds, directions, beside the end of a line |
| VA-7 | FR-3 | same | Typed points, damaged stored rules, limits |
| VA-8 | FR-3, FR-4 | `video-analysis.spec.ts` | Draw a zone and a line, Esc; a person who walks through both gives two popups and two history entries; wrong typed points; rules of another camera; delete |
| VA-9 | FR-7 | same | Three cameras: a box in each, one request at a time, a zone of one camera only and one entry for it, a camera that stops, the Tools tab's analysis waits and goes on, closing; the people of FR-10 with their camera |
| VA-10 | FR-9 | `tests/unit/video-analysis.test.js` | Parts cover the picture and share a strip; an object in two parts, one that a border cuts, a piece of another, a person in front of a car |
| VA-11 | FR-8, FR-9 | same | How many parts: speed, shape, small pictures, several cameras, no jumping back and forth; damaged settings |
| VA-12 | FR-8, FR-9 | `tests/window-ui-equivalence/video-analysis.spec.ts` | The settings start a running analysis again and are kept; no graphics card; a model that is not here |
| VA-13 | FR-9 | `tests/unit/video-analysis.test.js` | Noise is no change; a person of 10×24 pixels who comes, goes or moves 5 pixels is; a slow change adds up; again after 5 s; other settings |
| VA-14 | FR-3 | same | A weak box goes on with a known object for as long as it takes, begins none, and is no second box of someone who was found |
| VA-15 | FR-10 | same | Who can be compared (size, border, behind somebody); only other cameras; several pictures together; whose picture is next; an hour; forget all |
| VA-16 | FR-10 | `video-analysis.spec.ts`, a stand-in worker that compares colors | Off at first and without a worker; the model is missing; three cameras; likeness; keyboard focus while pictures come in; the list of one camera; nothing stored; off forgets |
| VA-17 | FR-11 | `tests/unit/video-analysis.test.js` | Visits: once only, a break, a rule, another camera's turn, the end; searching over midnight and what began before; the recording of a moment, not a part that was cut out later |
| VA-18 | FR-11 | `video-analysis.spec.ts` | Off at first; kept, found by class and day; not recorded; kept after a reload, without a picture; forgotten |
| VA-19 | FR-11 | `video-analysis.spec.ts`, a stand-in host with the VP9 recordings of `tests/extension/fixtures/`, a stand-in model | MP4 and MPEG-DASH; one that can't be played; one that is still being recorded; the times; again without doubles |
| VA-20 | FR-12 | `tests/unit/video-analysis.test.js` | Each object once; a break is not watched; a new hour; what is not looked for; kinds of day; from how many days; an hour without itself; more, fewer, one where there is nobody; not before the hour is over |
| VA-21 | FR-12 | `video-analysis.spec.ts` | Nothing at first; four weeks of numbers put into the browser: a popup for one person where there is never anybody; the table, the unusual hour and its search; forgotten |
| TC-EXT-23 | FR-10 | `tests/extension/extension.spec.ts`, only with `ANALYSIS_PEOPLE=<folder>` | The real model in the extension, from a file or with `ANALYSIS_DOWNLOAD=1` from github.com; no request while it compares |
| TC-EXT-15 | FR-1, FR-6 | `tests/extension/extension.spec.ts` | The real model runs in the extension; every file comes from the extension; no worker before the switch is on, and none after |

With `ANALYSIS_PICTURE=<png with people>` TC-EXT-15 expects people in that picture. No such picture is in the repository.

By hand on 2026-12-31: the real model in the view with two tiles that showed a street picture: 4 people and 2 vehicles in each, 4.8 pictures a second together.

By hand, still open: real cameras in the view, real cameras by day and night, 30 minutes with and without analysis (dropped pictures, memory), H.265 and the canvas mode.

By hand on 2027-01-01 (TC-EXT-23): a street picture on one "camera", the same street a second later, mirrored and darker, on another: each of the 6 people found in the first had the right one as the most alike (51 to 78%). Still open: two real cameras.

By hand on 2027-01-02, with the built extension, the real host and the real model (Fast, processor): a VP9 recording of 35 s in which a street picture with a bus and people shows from second 4 to 10. Found: bus, and person × 3, both from second 4 to 9.
