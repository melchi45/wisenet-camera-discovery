# MRD — UI Translation (i18n) Component

| | |
|---|---|
| Title | UI Translation (i18n) Component — Market Requirements Document (MRD) |
| Abstract | Why the window UI needed more languages than English, and a setting to pick one. |
| Status | Implemented (phase 1) |
| Author | Youngho Kim |
| Milestone | Next release (on `main` after v1.3.5) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-24 | Youngho Kim | Initial MRD (ROADMAP F9, phase 1). |

## Market context

Every UI string was English and fixed; nothing used `chrome.i18n` or `_locales`. The installer is used
on site by integrators and installers worldwide, many of whom don't read English comfortably, and the
⚙️ Settings dialog had no language choice at all (ROADMAP F9). The user asked first for a Language
setting with Korean, then for the representative languages, at least 16 and at most 25.

## Needs

- Read the parts of the page used to find and connect to a camera in one's own language.
- Pick the language in ⚙️ Settings, or let it follow the browser.
- See the change at once, without reopening the window.
- Get the same behavior in the extension, the Node.js example page and the GitHub Pages demo.

## Why a page-side string table, not `chrome.i18n`

`chrome.i18n` exists only in the extension, and it follows the browser's UI language with no in-page
override. The same `src/shared-v2/` page also ships as the Node.js example page and the GitHub Pages
demo, so a plain string table bundled into `window.js` works identically everywhere and can switch at
runtime.

## Phasing

Phase 1 (this change): the mechanism, the Language setting, 20 languages, and the text a user needs
to discover and connect (header, toolbar, discovery panel title, connection card and status line,
device summary, Control tab names, and the whole Settings dialog). Phase 2 (ROADMAP F9): the Video/
Audio/Tools/Advanced tab contents, Playback, the log panel chrome, and right-to-left languages.
