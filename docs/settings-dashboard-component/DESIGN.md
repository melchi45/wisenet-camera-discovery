# DESIGN — Settings Dashboard Component

| | |
|---|---|
| Title | Settings Dashboard Component — Design Document |
| Abstract | Why the header lives outside `#container`, the `localStorage` store's fail-soft behavior, and how `../log-archive-component/` consumes it live. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial DESIGN. |
| 1.1 | 2026-09-16 | Youngho Kim | Documented the body height-budgeting fix below — `#app_header` sitting in normal flow above `#container` was overflowing `html`/`body`'s fixed 100%-viewport height by the header's own rendered height, silently clipped (not scrolled) by `window.css`'s `overflow: hidden`, permanently hiding the bottom of `#control-panel` (worst-case: the last, "ONVIF Information" collapsible panel). User-reported with a screenshot. |
| 1.2 | 2026-12-16 | Youngho Kim | SRS FR-10: third store `getOnvifToastSettings()`/`setOnvifToastSettings()`/`onOnvifToastSettingsChanged()` and three more form rows, consumed by `src/shared-v2/modules/onvifEventToast.ts`. |
| 1.3 | 2026-12-23 | Youngho Kim | Noted the one section in `#settings_form` that is not this component's: `src/shared-v2/modules/localDiscoveryServerSettings.ts` (window-ui FR-12.11) appends an extension-only section backed by `chrome.storage`, not this store. See "Sections owned by other modules". |
| 1.4 | 2026-12-23 | Youngho Kim | A second section in `#settings_form` that is not this component's: `src/shared-v2/modules/startupWindowSettings.ts` (window-ui FR-12.12) appends an extension-only "Browser startup" section stored in `chrome.storage.local`, before the FR-12.11 one. This component is unchanged. |
| 1.5 | 2026-12-24 | Youngho Kim | SRS FR-11: fourth store `getUiLanguageSetting()`/`setUiLanguageSetting()`/`onUiLanguageSettingChanged()` and the Language section, rendered first; every label goes through `../i18n-component/`'s `translateElement()`. The store only persists; applying the language is the page's job (`window.ts`). |

## Sections owned by other modules

`#settings_form` can hold sections this component does not render. The first is the extension-only
"Local WebSocket discovery server" section (`src/shared-v2/modules/localDiscoveryServerSettings.ts`,
window-ui SRS FR-12.11), appended after `mountSettingsForm()`. It stores in `chrome.storage`, not in
this component's `localStorage`, because the extension's service worker has to act on it and has no
`localStorage`. Keeping it out of this component keeps the component runtime-neutral (no
`IS_EXTENSION` branching). See `docs/local-ws-discovery-server/DESIGN.md`.

## Why `#app_header` sits outside `#container`

`dynamicLayout.ts`'s `applyLayout()`/`updateOrientation()` manage `#video-panel`'s sizing very
deliberately — its own comments state it must always be "exactly the video's own aspect-ratio-driven
height, never a fixed percentage," fixing a previously real, user-reported gap/overflow bug. Placing
`#app_header` as a sibling of `#container` (not a child of it, and not inside `#video-panel`/
`#control-panel`) means it participates in none of that flex-basis math at all — `#container`'s own
row/column split is computed exactly as before, with the header simply occupying its own space above
it in normal block flow. This was the deciding factor in choosing a header + modal over the
originally-requested "always-visible left-panel Log section" (MRD.md's "Alternatives considered") —
confirmed via `AskUserQuestion` after this exact risk was raised.

## Height budgeting: body's flex column layout

Sitting `#app_header` outside `#container` (above) has a consequence the original implementation
missed: `window.css`'s `html, body { height: 100%; overflow: hidden }` was written when `#container`
was `body`'s *only* child, sized to fill exactly that 100%. Once `#app_header` became a second,
normal-flow child rendered *before* `#container`, the two together are taller than `body`'s fixed
100% by the header's own rendered height (~41px) — and because `overflow: hidden` doesn't scroll,
that excess was silently clipped off the bottom instead, permanently hiding whatever `#control-panel`
content landed there (in practice, the last collapsible panel, "ONVIF Information").

The fix: `window.css`'s `body` rule is now `display: flex; flex-direction: column`, `#app_header` gets
`flex: 0 0 auto` (content-sized, never shrinks), and `#container` (`split-layout.css`) gets
`flex: 1 1 auto; min-height: 0` in place of its old `height: 100%`. This makes `#container` exactly
"whatever's left of the viewport after the header," so it never overflows `body`'s box in the first
place — `#control-panel`'s own `overflow-y: auto` (unchanged) is what makes its content, including
the last panel, reachable by scrolling *inside* the control column, matching the pre-header design
intent (`docs/window-ui/DESIGN.md`'s scrolling section) rather than reintroducing an outer page
scrollbar. `src/shared/window.html` (no header, `#container` still `position: absolute` there) is
unaffected — an absolutely-positioned element is removed from normal flow and ignores its parent's
`display: flex`.

## The settings store's fail-soft behavior

`getLogArchiveSettings()`/`setLogArchiveSettings()` wrap every `localStorage` access in try/catch:
a private-browsing context or an enterprise policy blocking storage shouldn't break the log archive
feature itself, just silently fall back to (`get`) or fail to persist (`set`, while still notifying
in-memory listeners so the current session's UI stays consistent even if nothing survives a reload).
Each of the two settings fields is validated and defaulted independently on read (rather than
rejecting the whole stored object if one field is bad) — a corrupted/partial JSON blob (e.g. from a
future version adding a third field, or a user manually editing `localStorage` in devtools) degrades
gracefully field-by-field instead of silently reverting both to defaults.

## How `../log-archive-component/` consumes this live

`log-archive.ts`'s `getRotateThresholdChars()`/`getMaxRotatedFiles()` call `getLogArchiveSettings()`
fresh every time `rotate()` runs — no caching, no subscription needed on that side. A plain
`localStorage.getItem()` + `JSON.parse()` is cheap enough that paying this cost on every rotation
(an infrequent event — by design, only once per `rotateThresholdMB` megabytes of content) is simpler
than keeping a cached value in sync via `onLogArchiveSettingsChanged()`. That listener API exists for
the settings *form* itself instead — so a second mounted instance (there isn't one today, but the
API supports it, MRD.md's "Why one general store") would stay visually in sync if the value changed
elsewhere.

## Components (Files)

- `src/component/settings-dashboard/settings-dashboard.ts` — the store (`getLogArchiveSettings()`/
  `setLogArchiveSettings()`/`onLogArchiveSettingsChanged()`; the same trio for `LogPanelSettings` and,
  since v1.2, `OnvifToastSettings`), `mountSettingsForm()`,
  `mountSettingsDashboardTrigger()`.
- `src/component/settings-dashboard/settings-dashboard.css` — `#app_header`/`#settings_button`
  styling (this component's only consumer of header chrome) and the settings form's row layout; the
  modal chrome itself (backdrop/box/close button) is `src/shared/css/modal.css`'s existing
  `.modal-popup`/`.modal-content-popup`/`.close-popup`, reused as-is.
- `src/shared-v2/window.html` — `#app_header` (title + `#settings_button`), `#settings_modal`
  (containing the `#settings_form` mount point).
- `src/shared-v2/modules/debugPanels.ts` — the `mountSettingsDashboardTrigger()`/
  `mountSettingsForm()` calls, at the end of `setupDebugPanels()` (which already owns everything
  about the four log panels this settings group configures).
- `scripts/build.js` — `buildSharedV2()` copies `settings-dashboard.css` into
  `dist/shared-v2-preview/css/`, and its final overwrite loop propagates it into
  `dist/chrome-extension/`/`dist/nodejs/examples/public/`'s `css/`.
