# SRS — Settings Dashboard Component

| | |
|---|---|
| Title | Settings Dashboard Component — Software Requirements Specification (SRS) |
| Abstract | Functional and non-functional requirements for the settings store, form, and modal trigger. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial SRS. |
| 1.2 | 2026-09-17 | Youngho Kim | Added a SECOND settings group, `LogPanelSettings` (`liveMaxChars`/`pausedMaxChars`) with its own `localStorage` key and its own get/set/onChange trio — how much text each log panel's `<textarea>` itself holds, previously hardcoded constants in `helpers.ts`. Deliberately a separate group rather than more fields on `LogArchiveSettings` (these govern the live panels, not the on-disk archive), which is what MRD.md's "Why one general store, not a log-archive-specific one" already called for. `mountSettingsForm()` renders both groups. Requested directly by the user as part of a fundamental review of log-panel memory use — see `../textarea-search-component/` FR-33. |
| 1.1 | 2026-09-16 | Youngho Kim | Revised FR-6: `#app_header` sitting outside `#container` alone wasn't sufficient — `body`'s own fixed `height: 100%` didn't budget the header's height out, silently overflowing and getting clipped by `overflow: hidden` (real bug, reported with a screenshot; the bottom of `#control-panel` was permanently hidden). Documents the `body`-becomes-a-column-flex-container fix. |
| 1.2 | 2026-12-16 | Youngho Kim | Added FR-10: a third settings group for ONVIF event popups (`docs/window-ui/SRS.md` FR-12.9). |
| 1.3 | 2026-12-24 | Youngho Kim | Added FR-11: a fourth group, the UI language (`docs/i18n-component/`). |

## Interface

```ts
export interface LogArchiveSettings {
  rotateThresholdMB: number;
  maxRotatedFiles: number;
}

export function getLogArchiveSettings(): LogArchiveSettings;
export function setLogArchiveSettings(settings: LogArchiveSettings): void;
export function onLogArchiveSettingsChanged(listener: (settings: LogArchiveSettings) => void): () => void; // returns unsubscribe

/** Second, independent group -- how much each LIVE log panel holds, vs. the
 *  on-disk archive settings above. Own localStorage key. */
export interface LogPanelSettings {
  liveMaxChars: number;    // default 100,000 -- normal ceiling
  pausedMaxChars: number;  // default 2,000,000 -- while scrolled up/searching/text selected; never below liveMaxChars
}

export function getLogPanelSettings(): LogPanelSettings;
export function setLogPanelSettings(settings: LogPanelSettings): void;
export function onLogPanelSettingsChanged(listener: (settings: LogPanelSettings) => void): () => void; // returns unsubscribe

export function mountSettingsForm(containerId: string): void;

export interface MountSettingsDashboardTriggerOptions {
  buttonId: string;
  modalId: string;
}
export function mountSettingsDashboardTrigger(config: MountSettingsDashboardTriggerOptions): void;
```

## Functional requirements

- **FR-1 (storage)**: settings persist to `localStorage` under one JSON key
  (`wisenet-log-archive-settings`) — not `chrome.storage.local`, so behavior is identical in both
  dist targets with no `IS_EXTENSION` branching.
- **FR-2 (defaults)**: `getLogArchiveSettings()` returns `{ rotateThresholdMB: 10, maxRotatedFiles: 20 }`
  when nothing is stored yet, or when stored JSON is missing/non-finite/out-of-range fields (each
  field falls back independently, not the whole object).
- **FR-3 (fail-soft storage access)**: a `localStorage` read/write that throws (private browsing,
  storage blocked by policy) is caught — `get` falls back to defaults, `set` still notifies
  in-memory listeners for the current session even though nothing persisted.
- **FR-4 (immediate save, no Save button)**: the form's two number inputs save on `change` — matches
  this codebase's existing toggle/checkbox convention of "changes take effect immediately."
- **FR-5 (input validation)**: a non-finite, non-positive threshold, or a non-finite, negative
  retention count, is not persisted — the previous stored value (or default) stays in effect until a
  valid value is entered.
- **FR-6 (header/gear button)**: `#app_header` sits outside `#container`'s own flex layout — see
  DESIGN.md for why this specifically avoids affecting `#video-panel`/`#control-panel` sizing.
  Being a sibling alone isn't sufficient, though: `body` (`window.css`) is now a column flex
  container (`display: flex; flex-direction: column`) so the header's own rendered height is
  budgeted out of `body`'s fixed 100% height *before* `#container` (`flex: 1 1 auto; min-height: 0`,
  `split-layout.css`) claims the rest — without this, `#container` silently overflowed `body`'s
  fixed height by the header's own height and was clipped (not scrolled) by `window.css`'s
  `overflow: hidden`, permanently hiding the bottom of `#control-panel`. Real bug, reported with a
  screenshot. See DESIGN.md's "Why `#app_header` sits outside `#container`" and `MEMORY.md`.
- **FR-7 (modal open/close)**: `mountSettingsDashboardTrigger()` wires the button to show the modal
  (`display: block`) and the modal's own `.close-popup` element(s) to hide it — a dedicated
  `#settings_modal` instance, not `modals.ts`'s `window.popup()`/`#myModal` (see MRD.md).
- **FR-8 (idempotency)**: a second `mountSettingsForm()`/`mountSettingsDashboardTrigger()` call for
  the same id(s) is a no-op past the first, guarded by `data-settings-form-mounted`/
  `data-settings-trigger-mounted` — same convention as every other `mount*()` component here.
- **FR-9 (log-panel capacity group)**: a second, independent settings group governing how much text
  each live log panel holds — `liveMaxChars` (default 100,000) and `pausedMaxChars` (default
  2,000,000), rendered as "Keep in panel (characters)" (`#settings_live_panel_max_chars`) and "Keep
  while paused (characters)" (`#settings_paused_panel_max_chars`) in the same form, with the same
  save-on-`change`/no-Save-button and invalid-input rules as FR-4/FR-5. Stored under its own
  `localStorage` key (`wisenet-log-panel-settings`), not merged into FR-1's key: these govern the
  live panels, the first group governs the on-disk archive. `getLogPanelSettings()` clamps
  `pausedMaxChars` up to at least `liveMaxChars` on both read and save — a paused panel that trimmed
  *harder* than a following one would shift exactly the content the pause exists to hold still.
  Consumed by `helpers.ts`'s `appendLogPanelLine()`, read fresh per append (see
  `../textarea-search-component/SRS.md` FR-33).
- **FR-10 (ONVIF event popup group)**: a third, independent group (`OnvifToastSettings`) for
  `../window-ui/SRS.md` FR-12.9 — `enabled` (default `true`, checkbox
  `#settings_onvif_toast_enabled`, "Pop up ONVIF events"), `durationSec` (default 4, 1–30, number
  input `#settings_onvif_toast_duration_sec`) and `topicFilter` (default `''` = all, text input
  `#settings_onvif_toast_topic_filter`, comma-separated). Own `localStorage` key
  (`wisenet-onvif-toast-settings`); `getOnvifToastSettings()` clamps `durationSec` into 1–30 and
  falls back per field on a missing/wrong-typed value. Same save-on-`change` rule as FR-4; a
  duration outside 1–30 is ignored, not saved (FR-5). Read fresh on every popup by
  `src/shared-v2/modules/onvifEventToast.ts`.
- **FR-11 (UI language group)**: a fourth group, one value: `auto` or a language code from
  `../i18n-component/` (`LanguageSetting`). Own `localStorage` key (`wisenet-ui-language`), stored as
  the plain string; `getUiLanguageSetting()` reads an unknown or missing value as `auto`.
  `setUiLanguageSetting()` saves and notifies `onUiLanguageSettingChanged()` listeners; the page
  applies it (`window.ts` → `setLanguage()`). `mountSettingsForm()` renders it first, as the
  `#settings_language` section with `#settings_language_select`, and every label the component
  renders is translated (`../i18n-component/` SRS FR-5).

## Non-functional requirements

- **NFR-1 (no new dependency)**: pure DOM/`localStorage` APIs, no new `package.json` dependency.
- **NFR-2 (theme-aware)**: component-specific styling uses `window.css`'s existing custom properties.
- **NFR-3 (`src/shared-v2/`-only)**: not wired into `src/shared/window.ts`/`window.html`.
