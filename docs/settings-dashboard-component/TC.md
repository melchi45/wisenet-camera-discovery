# TC — Settings Dashboard Component

| | |
|---|---|
| Title | Settings Dashboard Component — Test Cases (TC) |
| Abstract | Test procedures for the header/gear icon, modal open/close, and settings persistence — automated in `tests/window-ui-equivalence/log-archive-and-settings.spec.ts`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial TC. |
| 1.1 | 2026-09-16 | Youngho Kim | Added TC-6 (header height budgeted out of the viewport, regression test for a real screenshot-reported bug where `#control-panel`'s bottom got silently clipped) — automated in `tests/window-ui-equivalence/log-archive-and-settings.spec.ts`. |
| 1.2 | 2026-12-16 | Youngho Kim | Added TC-7 (FR-10, ONVIF event popup settings). |
| 1.3 | 2026-12-24 | Youngho Kim | Added TC-8 (FR-11, UI language). |

All of the below are automated — run via
`npx playwright test tests/window-ui-equivalence/log-archive-and-settings.spec.ts`.

| ID | Title | Preconditions | Steps | Expected result |
|---|---|---|---|---|
| TC-1 | Gear icon opens the modal | Fresh page load | Click `#settings_button` | `#settings_modal` becomes visible (FR-7). |
| TC-2 | Close button closes the modal | Modal open (TC-1) | Click the modal's close (`×`) button | `#settings_modal` hides again (FR-7). |
| TC-3 | Defaults show on a fresh profile | Fresh page load, nothing in `localStorage` for this key | Open the modal | The two inputs show 10 (MB) and 20 (files) (FR-2). |
| TC-4 | Changing a value persists immediately | Modal open | Change either input, blur/change it | `localStorage.getItem('wisenet-log-archive-settings')` reflects the new value with no separate Save action (FR-4). |
| TC-5 | `#video-panel`'s sizing is unaffected by the new header | Any viewport size/orientation | Compare `#video-panel`'s rendered box before/after this change | Identical — `#app_header` sits outside `#container` entirely (FR-6). |
| TC-6 | Header height is budgeted out of the viewport | Fresh page load | Measure `#app_header`/`#container`'s rendered heights against `body.clientHeight`, and `#control-panel`'s bottom edge against `body`'s | `header + container <= body.clientHeight`; `#control-panel`'s bottom does not extend past `body`'s (FR-6) — regression test for the real bug where it silently did, clipping the last panel (ONVIF Information) out of view. |
| TC-7 | ONVIF popup settings persist and validate | Fresh page load, modal open | Uncheck "Pop up ONVIF events", set duration to 2, set the filter to `Motion`; then set duration to 99 | `localStorage['wisenet-onvif-toast-settings']` = `{enabled:false,durationSec:2,topicFilter:'Motion'}`; the out-of-range 99 is not saved (FR-10). `onvif-event-toast.spec.ts` TC-S7. |
| TC-8 | Language choice persists and applies | Fresh page load, browser `en-US`, modal open | Select 한국어; reload; reopen the modal | The page switches to Korean at once, `localStorage['wisenet-ui-language']` = `ko`, the select still shows 한국어 after the reload (FR-11). `i18n.spec.ts` TC-I18N-2. |
