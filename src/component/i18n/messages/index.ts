// Every language with a table, in the order ⚙️ Settings lists them. `name`
// is the language's own name (an endonym), never translated, so a user who
// picked the wrong language can still find their own.
//
// Adding a language: add its table file (typed Record<MessageKey, string>,
// so a missing key fails the build), import it here, and add it to both
// LANGUAGES and TABLES. Right-to-left languages (Arabic, Hebrew, ...) also
// need the page laid out right-to-left first; see docs/i18n-component/.

import { en, type MessageKey } from './en';
import { ko } from './ko';
import { ja } from './ja';
import { zhCN } from './zh-CN';
import { zhTW } from './zh-TW';
import { es } from './es';
import { ptBR } from './pt-BR';
import { fr } from './fr';
import { de } from './de';
import { it } from './it';
import { nl } from './nl';
import { pl } from './pl';
import { cs } from './cs';
import { ru } from './ru';
import { uk } from './uk';
import { tr } from './tr';
import { vi } from './vi';
import { th } from './th';
import { id } from './id';
import { hi } from './hi';

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'ko', name: '한국어' },
  { code: 'ja', name: '日本語' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'es', name: 'Español' },
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'it', name: 'Italiano' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'cs', name: 'Čeština' },
  { code: 'ru', name: 'Русский' },
  { code: 'uk', name: 'Українська' },
  { code: 'tr', name: 'Türkçe' },
  { code: 'vi', name: 'Tiếng Việt' },
  { code: 'th', name: 'ไทย' },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'hi', name: 'हिन्दी' },
] as const;

export type Locale = (typeof LANGUAGES)[number]['code'];

export const TABLES: Record<Locale, Record<MessageKey, string>> = {
  en,
  ko,
  ja,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  es,
  'pt-BR': ptBR,
  fr,
  de,
  it,
  nl,
  pl,
  cs,
  ru,
  uk,
  tr,
  vi,
  th,
  id,
  hi,
};
