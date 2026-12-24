// Page-side UI translation (ROADMAP F9, phase 1) -- see docs/i18n-component/.
//
// No library and no chrome.i18n: chrome.i18n exists only in the extension,
// and the same src/shared-v2/ page also ships as the Node.js example page
// and the GitHub Pages demo. A plain string table works identically in all
// three.
//
// Two ways text gets translated:
//   - Markup: an element carries data-i18n="<key>" (its textContent), and/or
//     data-i18n-title / data-i18n-placeholder / data-i18n-aria-label (those
//     attributes). applyTranslations() rewrites them all; it runs once at
//     startup and again on every language change.
//   - Code: t('<key>', { name: value }) for text a module builds or updates
//     itself. A module whose text is already on screen re-renders it from
//     onLocaleChanged(). For text a module builds once and never changes,
//     translateElement() sets the text AND the data-i18n attribute, so the
//     next applyTranslations() picks it up without a listener.
//
// English is the source table and the fallback: a key missing from another
// table (only possible through a cast; ko.ts is typed against en.ts) shows
// the English text.

import { en, type MessageKey } from './messages/en';
import { TABLES, type Locale } from './messages/index';

export type { MessageKey, Locale };
export { LANGUAGES } from './messages/index';

/** What the user picks in ⚙️ Settings; 'auto' follows the browser. */
export type LanguageSetting = 'auto' | Locale;

export const LOCALES = Object.keys(TABLES) as Locale[];

function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TABLES, value);
}

/** Pure: one BCP 47 tag (as in navigator.languages) -> the table that
 *  serves it, or null. Exact match first (case-insensitive); then Chinese
 *  by script/region (Traditional for zh-Hant, TW, HK, MO; Simplified for
 *  the rest), Portuguese to pt-BR, and any other language by its base
 *  subtag. */
export function matchLocale(tag: string): Locale | null {
  const lower = String(tag).toLowerCase();
  const exact = LOCALES.find((code) => code.toLowerCase() === lower);
  if (exact !== undefined) return exact;
  const parts = lower.split(/[-_]/);
  const base = parts[0];
  if (base === 'zh') {
    const traditional = parts.slice(1).some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo');
    return traditional ? 'zh-TW' : 'zh-CN';
  }
  if (base === 'pt') return 'pt-BR';
  return isLocale(base) ? base : null;
}

let currentSetting: LanguageSetting = 'auto';
let currentLocale: Locale = 'en';

type LocaleChangeListener = (locale: Locale) => void;
const listeners: LocaleChangeListener[] = [];

/** Pure: the setting plus the browser's preferred languages (most preferred
 *  first, as navigator.languages) -> the table to use. 'auto' takes the
 *  first preferred language that has a table, else English. */
export function resolveLocale(setting: LanguageSetting, preferred: readonly string[]): Locale {
  if (setting !== 'auto') {
    return setting;
  }
  for (const tag of preferred) {
    const match = matchLocale(tag);
    if (match !== null) {
      return match;
    }
  }
  return 'en';
}

/** Pure: anything stored (or nothing) -> a valid setting, default 'auto'. */
export function normalizeLanguageSetting(raw: unknown): LanguageSetting {
  return raw === 'auto' || isLocale(raw) ? raw : 'auto';
}

function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return [...navigator.languages];
  }
  return navigator.language ? [navigator.language] : [];
}

export function getLocale(): Locale {
  return currentLocale;
}

export function getLanguageSetting(): LanguageSetting {
  return currentSetting;
}

/** The text for `key` in the current language, with {name} placeholders
 *  filled from `params`. A placeholder without a value is left as is. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = TABLES[currentLocale][key] ?? en[key] ?? key;
  if (params === undefined) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match);
}

function isMessageKey(key: string | undefined): key is MessageKey {
  return key !== undefined && Object.prototype.hasOwnProperty.call(en, key);
}

const ATTRIBUTE_BINDINGS: ReadonlyArray<[dataAttribute: string, target: string]> = [
  ['data-i18n-title', 'title'],
  ['data-i18n-placeholder', 'placeholder'],
  ['data-i18n-aria-label', 'aria-label'],
];

/** Rewrites every data-i18n* element under `root` (and `root` itself) in
 *  the current language. Unknown keys are left untouched. */
export function applyTranslations(root: ParentNode = document): void {
  const elements: Element[] = [];
  if (root instanceof Element) {
    elements.push(root);
  }
  root.querySelectorAll('[data-i18n], [data-i18n-title], [data-i18n-placeholder], [data-i18n-aria-label]')
    .forEach((el) => elements.push(el));
  for (const el of elements) {
    const textKey = el.getAttribute('data-i18n') ?? undefined;
    if (isMessageKey(textKey)) {
      el.textContent = t(textKey);
    }
    for (const [dataAttribute, target] of ATTRIBUTE_BINDINGS) {
      const key = el.getAttribute(dataAttribute) ?? undefined;
      if (isMessageKey(key)) {
        el.setAttribute(target, t(key));
      }
    }
  }
}

/** For text a module builds once: sets the text now and marks the element
 *  so later language changes rewrite it too. Returns the element. */
export function translateElement<T extends Element>(el: T, key: MessageKey): T {
  el.setAttribute('data-i18n', key);
  el.textContent = t(key);
  return el;
}

/** Same as translateElement(), for an attribute (title, placeholder or
 *  aria-label). */
export function translateAttribute<T extends Element>(el: T, attribute: 'title' | 'placeholder' | 'aria-label', key: MessageKey): T {
  el.setAttribute(`data-i18n-${attribute}`, key);
  el.setAttribute(attribute, t(key));
  return el;
}

/** Returns an unsubscribe function. Listeners run after applyTranslations(). */
export function onLocaleChanged(listener: LocaleChangeListener): () => void {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index !== -1) {
      listeners.splice(index, 1);
    }
  };
}

function applyLocale(next: Locale, force: boolean): void {
  const changed = next !== currentLocale;
  currentLocale = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  if (!changed && !force) {
    return;
  }
  if (typeof document !== 'undefined') {
    applyTranslations(document);
  }
  listeners.slice().forEach((listener) => listener(next));
}

/** Applies a setting: resolves it, translates the page, and notifies
 *  listeners when the language actually changed. */
export function setLanguage(setting: LanguageSetting): void {
  currentSetting = normalizeLanguageSetting(setting);
  applyLocale(resolveLocale(currentSetting, browserLanguages()), false);
}

let languageChangeWired = false;

/** Call once at startup, before modules build their text. Translates the
 *  static markup even when the language is English (a no-op rewrite), so
 *  markup and table can't silently disagree. While the setting is 'auto',
 *  a browser language change (the `languagechange` event) re-resolves. */
export function initI18n(setting: LanguageSetting): void {
  currentSetting = normalizeLanguageSetting(setting);
  applyLocale(resolveLocale(currentSetting, browserLanguages()), true);
  if (!languageChangeWired && typeof window !== 'undefined') {
    languageChangeWired = true;
    window.addEventListener('languagechange', () => {
      if (currentSetting === 'auto') {
        applyLocale(resolveLocale('auto', browserLanguages()), false);
      }
    });
  }
}
