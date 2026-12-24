# DESIGN — UI Translation (i18n) Component

| | |
|---|---|
| Title | UI Translation (i18n) Component — Design (DESIGN) |
| Abstract | How the translation mechanism is put together, and what to watch when extending it. |
| Status | Implemented (phase 1) |
| Author | Youngho Kim |
| Milestone | Next release (on `main` after v1.3.5) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-24 | Youngho Kim | Initial DESIGN (ROADMAP F9, phase 1). |

## Files

| File | Role |
|---|---|
| `src/component/i18n/i18n.ts` | `t()`, `applyTranslations()`, `translateElement()`/`translateAttribute()`, `matchLocale()`/`resolveLocale()`, `initI18n()`/`setLanguage()`, `onLocaleChanged()`. No DOM access at import time. |
| `src/component/i18n/messages/en.ts` | Source table, `as const`; its keys are `MessageKey`. |
| `src/component/i18n/messages/<code>.ts` | One table per language, `Record<MessageKey, string>`. |
| `src/component/i18n/messages/index.ts` | `LANGUAGES` (order and own names) and `TABLES`. |
| `src/component/settings-dashboard/settings-dashboard.ts` | The `wisenet-ui-language` store and the Language section. |
| `src/shared-v2/window.ts` | `initI18n(getUiLanguageSetting())` first; `onUiLanguageSettingChanged(setLanguage)`. |

## Two paths for text

Static markup carries `data-i18n*` attributes, so one `applyTranslations(document)` per change covers
it. Text a module writes later uses `t()`. When that text is a fixed key (collapse button, password
toggle label, theme label, stream indicator, settings sections built in code), the module calls
`translateElement()`, which also writes the key into `data-i18n`, so the next global
`applyTranslations()` rewrites it with no listener. Text composed from state (the status line with a
target address, failure hints, device summary, recent-device chips, local discovery server status)
is kept as a function and re-rendered from `onLocaleChanged()`. `connectionPanel.ts` stores the status
line's text and hint as closures for that reason, so a language change re-renders them without
repeating `setStatus()`'s side effects (hiding the certificate button, re-marking an empty field).

## Why English is applied too

`initI18n()` runs `applyTranslations()` even for English. The rewrite is a no-op when markup and
`en.ts` agree, and makes any disagreement visible immediately in the equivalence suite instead of
only in other languages.

## Leaf elements only

`applyTranslations()` sets `textContent`, which would delete child elements, so `data-i18n` goes only on
elements whose sole content is the text. The automatic-discovery checkbox's text was wrapped in a
`<span>` for that reason; the theme label's `<em>` and the device summary's `<dt>` are already leaves.

## Language list

20 left-to-right languages, chosen as the representative languages of the product's markets: English,
Korean, Japanese, Simplified and Traditional Chinese, Spanish, Brazilian Portuguese, French, German,
Italian, Dutch, Polish, Czech, Russian, Ukrainian, Turkish, Vietnamese, Thai, Indonesian, Hindi.
Arabic and Hebrew were left out of phase 1: they need `dir="rtl"` and a mirrored layout, which the
split video/control layout (`dynamicLayout.ts`) was never designed for.

## Translation quality

`en.ts` and `ko.ts` were written by hand. The other 18 tables were machine-written from `en.ts`,
following `ko.ts`'s choices (product and protocol names, URLs, the English log panel names and the
"Use"/"💾 Save to file" labels that stay English on the page). They need a native speaker's review;
the unit test only guarantees keys, non-empty values and placeholders.

## Tests

`tests/unit/i18n.test.js` bundles the module with esbuild and checks the tables (count, key sets,
placeholders) and the resolution rules. `tests/window-ui-equivalence/i18n.spec.ts` drives the page.
`playwright.config.ts` pins `locale: 'en-US'` so the equivalence specs stay English whatever the
machine's language.
