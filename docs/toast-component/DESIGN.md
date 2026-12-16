# DESIGN — Toast Component

| | |
|---|---|
| Title | Toast Component — Design (DESIGN) |
| Abstract | How `mountToastStack()` is built and why. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.7) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-16 | Youngho Kim | Initial DESIGN. |

## Why generated markup, appended to `<body>`

Like `mountTextareaSearch()`, there is no existing markup to enhance. The stack is a `<body>` child
with `position: fixed`, so it is out of normal flow: `<body>` is a column flex container that budgets
`#app_header` + `#container` into the viewport height (see `../settings-dashboard-component/
DESIGN.md`), and a flow sibling would break that. It is only *positioned* over the anchor;
`#video-panel` itself is never touched, because `src/shared-v2/modules/dynamicLayout.ts` locks its
size to the video element.

## Timer bookkeeping

Each active toast keeps `remainingMs` and `startedAt`. Pausing subtracts the elapsed time;
resuming re-arms with the remainder, floored at 1 s so a toast whose time ran out while hovered
does not vanish the instant the pointer leaves.

## Why `textContent` only

The first consumer passes values straight from a camera's metadata stream (`tt:SimpleItem` values,
topic text). Building the toast with `createElement`/`textContent` makes markup injection impossible
by construction.

## Components (Files)

- `src/component/toast/toast.ts` — `mountToastStack()`.
- `src/component/toast/toast.css` — stack/toast styles, tones, enter/leave animation, reduced motion.
- `src/shared-v2/window.html` — links `css/toast.css`.
- `scripts/build.js` — `buildSharedV2()` copies `toast.css` to `dist/shared-v2-preview/css/` and its
  overwrite loop propagates it to `dist/chrome-extension/` and `dist/nodejs/examples/public/`.
- Consumer: `src/shared-v2/modules/onvifEventToast.ts` (`docs/window-ui/DESIGN.md` "FR-12.9: ONVIF
  event notifications").
