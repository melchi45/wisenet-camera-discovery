# SRS — UI Translation (i18n) Component

| | |
|---|---|
| Title | UI Translation (i18n) Component — Software Requirements Specification (SRS) |
| Abstract | Functional requirements for src/component/i18n/ and its Settings section. |
| Status | Implemented (phase 1) |
| Author | Youngho Kim |
| Milestone | v1.4.0 |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-24 | Youngho Kim | Initial SRS (ROADMAP F9, phase 1). |
| 1.1 | 2026-12-25 | Youngho Kim | FR-10: what phase 2 translates so far. |
| 1.2 | 2026-12-25 | Youngho Kim | FR-11. |
| 1.3 | 2026-12-25 | Youngho Kim | FR-12. |
| 1.4 | 2026-12-29 | Youngho Kim | FR-13. |

## Functional requirements

- **FR-1 (tables)**: `src/component/i18n/messages/en.ts` is the source table. Every other table is
  `Record<MessageKey, string>`, so a missing key fails the build; `messages/index.ts` lists each
  language once in `LANGUAGES` (code + own name, in Settings order) and `TABLES`. There are 16 to 25
  languages. Every table keeps each English `{placeholder}` exactly.
- **FR-2 (English unchanged)**: `en.ts` values equal the text the page showed before translation;
  markup text equals its key's English value.
- **FR-3 (lookup)**: `t(key, params?)` returns the current language's text, falling back to English,
  with `{name}` replaced from `params` (a placeholder with no value stays as is).
- **FR-4 (markup)**: `applyTranslations(root)` rewrites `textContent` of `[data-i18n]` and the
  `title`/`placeholder`/`aria-label` attributes named by `data-i18n-title`/`-placeholder`/
  `-aria-label`. Only leaf elements carry `data-i18n`. Unknown keys are left alone.
- **FR-5 (built text)**: `translateElement(el, key)`/`translateAttribute(el, attr, key)` set the text
  and the matching `data-i18n*` attribute, so later language changes rewrite it. Text built from
  state (status line, device summary, recent chips, local discovery server status) re-renders from
  `onLocaleChanged()`.
- **FR-6 (resolution)**: setting `auto` takes the first entry of `navigator.languages` that
  `matchLocale()` maps to a table, else `en`. `matchLocale()`: exact code (case-insensitive); `zh`
  with `Hant`/`TW`/`HK`/`MO` → `zh-TW`, other `zh` → `zh-CN`; `pt*` → `pt-BR`; otherwise the base
  subtag. While `auto`, a `languagechange` event re-resolves.
- **FR-7 (apply)**: `initI18n(setting)` runs first in `window.ts`'s `DOMContentLoaded` handler,
  before any module builds text; `setLanguage(setting)` applies a change, sets `<html lang>`, runs
  `applyTranslations(document)`, then the listeners.
- **FR-8 (setting)**: `settings-dashboard.ts` stores the choice under `localStorage`
  `wisenet-ui-language` (`getUiLanguageSetting`/`setUiLanguageSetting`/`onUiLanguageSettingChanged`;
  unknown values read as `auto`). `mountSettingsForm()` puts `#settings_language` first: an
  `<h3>`, `#settings_language_select` (`auto`, then every `LANGUAGES` entry under its own name with
  `lang` set) and a hint. Changing it saves and applies at once.
- **FR-9 (not translated)**: camera/SUNAPI error messages passed through as hints, URLs, model
  names and log lines stay as they are.
- **FR-10 (phase 2 so far)**: the discovery list, the Video tab's labels and player buttons (with their
  tooltips), the calendar legend and the event history dialog. Badges, counts and the "not answering"
  line are rebuilt from `onLocaleChanged()` without re-rendering the rows, so the selection stays. The
  exported discovery CSV has the table's headers, so they follow the language; the event history's
  CSV headers are always English.
- **FR-11 (phase 2)**: the Audio, Tools and Advanced tabs' labels and buttons, the profile badges, and the
  event timeline's toolbar, event list and overview caption. The timeline component imports this one
  directly. The overview caption changes with the next search, not at once.
- **FR-12 (phase 2)**: the log panels' controls (`textarea-search`, `log-archive`), the message dialog
  (`modals.ts` `showMessage()`/`showError()`, which write text and never markup), and the calendar. Month
  and weekday names come from `Intl`, always in the Gregorian calendar, not from the tables.
- **FR-13 (phase 2, extension only)**: the texts the browser itself shows are in
  `src/chrome-extension/_locales/<language>/messages.json`: the extension's description and the toolbar icon's
  "Open window" menu entry. Same 20 languages as the page, but always the **browser's** language: the ⚙️ setting has
  no effect on them. The extension's name stays English, because the install guide tells people to look for it.
