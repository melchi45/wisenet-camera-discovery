# PRD — Toast Component

| | |
|---|---|
| Title | Toast Component — Product Requirements Document (PRD) |
| Abstract | Goals, non-goals and success criteria for the toast stack and its first use, ONVIF event popups. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.7) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-16 | Youngho Kim | Initial PRD. |

## Goals

- A toast stack positioned over the video's top-right corner, newest on top, at most 3 visible.
- Each toast: title, optional time, message, detail; a tone (info / warn / alarm); auto-dismiss
  after a configurable duration; hover pauses it; × dismisses; optional click action.
- First consumer: ONVIF event popups (`docs/window-ui/SRS.md` FR-12.9), configurable in the ⚙️
  Settings dashboard (on/off, duration, topic filter).

## Non-Goals

- No persistence or history of past toasts (the ONVIF log panel and its archive already are that).
- No jump to the exact log line on click yet: `mountTextareaSearch()` has no programmatic search.
- No OS-level notifications (`Notification` API).
- `src/shared/` (legacy page) is unchanged.

## Success criteria

- A real motion/relay event produces exactly one toast per on-edge; stream start produces none.
- Popups do not change `#video-panel`'s size or `<body>`'s layout.
- Camera-supplied strings can never inject markup.
