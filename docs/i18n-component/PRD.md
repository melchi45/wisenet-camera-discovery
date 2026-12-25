# PRD — UI Translation (i18n) Component

| | |
|---|---|
| Title | UI Translation (i18n) Component — Product Requirements Document (PRD) |
| Abstract | What phase 1 of UI translation delivers. |
| Status | Implemented (phase 1) |
| Author | Youngho Kim |
| Milestone | Next release (on `main` after v1.3.5) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-24 | Youngho Kim | Initial PRD (ROADMAP F9, phase 1). |
| 1.1 | 2026-12-25 | Youngho Kim | Phase 2, first part: discovery list, Video tab, calendar legend, event history. |
| 1.2 | 2026-12-25 | Youngho Kim | Phase 2, second part: Audio/Tools/Advanced tabs, playback timeline, profile badges. |
| 1.3 | 2026-12-25 | Youngho Kim | Phase 2, last part: log panel controls, calendar names, message dialogs. |

## Goals

- A Language section first in ⚙️ Settings: *Auto (browser language)* plus 20 languages, each listed
  under its own name. Saved like the other settings (`localStorage`), applied immediately.
- 20 languages: English, Korean, Japanese, Simplified Chinese, Traditional Chinese, Spanish,
  Portuguese (Brazil), French, German, Italian, Dutch, Polish, Czech, Russian, Ukrainian, Turkish,
  Vietnamese, Thai, Indonesian, Hindi.
- *Auto* follows the browser's preferred languages, including Chinese by script/region and any
  Portuguese to Brazilian Portuguese; a browser language with no table falls back to English.
- Translated in phase 1: header ⚙️ label, toolbar buttons and the automatic-discovery checkbox,
  the dark/light mode label, the Discovery result and Control panel titles, the list collapse button,
  recent-device chips, the whole connection card (labels, placeholder, buttons, status line, hints),
  the device summary card, the Control tab names, and every section of the Settings dialog.
- English text is unchanged, so the equivalence suite against the legacy page still passes.

## Phase 2, first part

The discovery list (columns, toolbar, badges, counts), the Video tab's own labels and player buttons,
the calendar legend and the event history dialog.

Second part: the Audio, Tools and Advanced tabs, the playback timeline's toolbar and event list, and the
profile badges.

Last part: the log panels' titles, buttons and search bar, the calendar's month and weekday names, and the
page's own message dialogs.

## Non-goals (so far)

- Log lines, camera responses, error text from the player or the camera, event names, event toasts, tooltips
  with a time in them, and the player's own right-click menu. These stay English (the Language hint names
  the main ones). So do product and codec terms (SUNAPI, GMT, FrameDrop, wasm, …).
- Right-to-left languages (Arabic, Hebrew): they need the page laid out right-to-left first.
- The extension's name/description in `manifest.json` (`_locales`).
- `src/shared/` (the legacy page).
- Native-speaker review: the 18 non-English, non-Korean tables were machine-written and are marked
  for review in DESIGN.md.
