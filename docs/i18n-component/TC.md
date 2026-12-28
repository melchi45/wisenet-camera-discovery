# TC — UI Translation (i18n) Component

| | |
|---|---|
| Title | UI Translation (i18n) Component — Test Cases (TC) |
| Abstract | Test cases for UI translation and the Language setting. |
| Status | Implemented (phase 1) |
| Author | Youngho Kim |
| Milestone | v1.4.0 |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-24 | Youngho Kim | Initial TC (ROADMAP F9, phase 1). |
| 1.1 | 2026-12-25 | Youngho Kim | Added TC-I18N-6. |
| 1.2 | 2026-12-25 | Youngho Kim | Added TC-I18N-7. |
| 1.3 | 2026-12-25 | Youngho Kim | Added TC-I18N-8. |

Page tests: `tests/window-ui-equivalence/i18n.spec.ts` (new page only), run with
`npx playwright test tests/window-ui-equivalence/i18n.spec.ts` after `npm run build`. Unit tests:
`tests/unit/i18n.test.js` (`npm run test:unit`).

| ID | Title | Preconditions | Steps | Expected result |
|---|---|---|---|---|
| TC-I18N-1 | English browser | Browser `en-US`, nothing stored | Open the page; open ⚙️ | `<html lang="en">`; English text; select shows Auto (FR-2, FR-6, FR-8). |
| TC-I18N-2 | Choose Korean, reload, back to English | Browser `en-US` | Select 한국어; check text; reload; select English | Korean text in markup, status line, placeholder, aria-label and settings sections; kept after reload; English text back after English (FR-4, FR-5, FR-7, FR-8). |
| TC-I18N-3 | Auto follows the browser | Browsers `ko-KR`, `zh-HK`, `zh-CN`, `pt-PT`, `ar-EG` | Open the page | `lang` and text are `ko`, `zh-TW`, `zh-CN`, `pt-BR`, `en` (FR-6). |
| TC-I18N-4 | Text set later follows the language | Korean chosen | Collapse the list; reveal the password; choose English | Korean "Show list" and "Hide password"; both English after switching (FR-5). |
| TC-I18N-5 | Every language applies | Browser `en-US` | Select each language in turn | Options are Auto plus `LANGUAGES` in order; each sets `lang` and its table's text (FR-1, FR-7). |
| TC-I18N-6 | Phase 2 texts | Browser `en-US`, one dispatched device, its row selected | Select 한국어; reload; open the event history; select English | Korean columns, count, badge, row buttons, player buttons, Live/Playback switch and history; the row stays selected; English again at the end (FR-10). |
| TC-I18N-7 | Audio/Tools/Advanced tabs | Browser `en-US` | Select 한국어; reload | Korean labels, mute switch and talk icon name; the checkbox inside the Show Statistics label is still there; Korean after the reload (FR-11). |
| TC-I18N-8 | Log panels, dialog | Browser `en-US` | Select 한국어; let the player report a 503 whose text has markup | Korean titles, buttons, search bar and "Save to file"; the checkbox stays in the Use label; the dialog is Korean and shows the markup as text (FR-12). The calendar is in window-ui TC-31. |
| TC-I18N-U1 | Tables complete | — | Unit test | 16–25 languages; every table has en's keys, non-empty, same placeholders (FR-1). |
| TC-I18N-U2 | Resolution | — | Unit test | `resolveLocale`/`matchLocale`/`normalizeLanguageSetting` cases, `t()` placeholders (FR-3, FR-6). |
| TC-I18N-U3 | Browser texts | — | Unit test (`manifest-locales.test.js`); TC-EXT-10 in the extension | Same languages as the page, every text present, description within 132 characters; Chrome resolves both texts (FR-13). |
