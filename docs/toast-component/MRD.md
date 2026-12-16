# MRD — Toast Component

| | |
|---|---|
| Title | Toast Component — Market Requirements Document (MRD) |
| Abstract | Why the page needed transient popup notifications, first for ONVIF events. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.7) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-16 | Youngho Kim | Initial MRD. |

## Market context

ONVIF events (motion, relay, digital input, tampering, fire, temperature, ...) reach the page only as
XML lines appended to the ONVIF Information log panel (`docs/window-ui/SRS.md` FR-12.5). That panel
sits far down the Control column and also receives per-frame analytics metadata, so an event that
matters is easy to miss while watching the video. The user asked for a short popup over the video,
shown for a few seconds when an event fires.

## Needs

- Notice an event without looking away from the video.
- Not be flooded: cameras repeat state and replay it on every stream start.
- Keep working when the ONVIF log itself is switched off to save CPU.
- Get to the full XML when a popup is interesting.

## Why a new, generic component

Nothing on the page shows transient messages: `modals.ts`'s `popup()` is a blocking modal. A small,
reusable stack (`src/component/toast/`) keeps ONVIF-specific logic (`src/shared-v2/modules/
onvifEvents.ts`) separate from presentation, so a later feature (connection lost, recording
started, ...) can reuse it.
