# Video analysis: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | First version, phase 1. |

| ID | For | Where | Checks |
|---|---|---|---|
| VA-1 | FR-2 | `tests/unit/video-analysis.test.js` | Fit of the picture, order of the colours, boxes from made-up model output, overlap filter, limits of the picture, counts |
| VA-2 | FR-1, FR-5 | same | Damaged settings; the pace |
| VA-3 | FR-1, FR-2 | `tests/window-ui-equivalence/video-analysis.spec.ts`, a stand-in worker | Position of a box, classes and confidence in the request, no second picture while one is analyzed, boxes gone after a stop, a late answer for another video, an error, off ends the worker |
| VA-4 | FR-1 | same | Not shown outside the extension |
| TC-EXT-15 | FR-1, FR-6 | `tests/extension/extension.spec.ts` | The real model runs in the extension; every file comes from the extension; no worker before the switch is on, and none after |

With `ANALYSIS_PICTURE=<png with people>` TC-EXT-15 expects people in that picture. No such picture is in the repository.

By hand, still open: real cameras by day and night, 30 minutes with and without analysis (dropped pictures, memory), H.265 and the canvas mode.
