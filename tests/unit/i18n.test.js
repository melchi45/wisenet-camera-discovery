'use strict';

// docs/i18n-component/ (ROADMAP F9): the page-side translation tables and
// language resolution in src/component/i18n/. DOM-free parts only; the
// page behavior is covered by tests/window-ui-equivalence/i18n.spec.ts.
// The module and its tables are bundled in-memory with esbuild.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

function loadBundle(entry) {
  const result = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '..', '..', entry)],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'es2020',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
}

const i18n = loadBundle('src/component/i18n/i18n.ts');
const { TABLES, LANGUAGES } = loadBundle('src/component/i18n/messages/index.ts');

const placeholders = (text) => (text.match(/\{\w+\}/g) || []).slice().sort();

test('16 to 25 languages, each listed once with a table', () => {
  const codes = LANGUAGES.map((l) => l.code);
  assert.ok(codes.length >= 16 && codes.length <= 25, `got ${codes.length}`);
  assert.deepStrictEqual(new Set(codes).size, codes.length);
  assert.deepStrictEqual(codes.slice().sort(), Object.keys(TABLES).sort());
  assert.strictEqual(codes[0], 'en');
});

test('every table has exactly the English keys, non-empty, with the same placeholders', () => {
  const keys = Object.keys(TABLES.en).sort();
  for (const [code, table] of Object.entries(TABLES)) {
    assert.deepStrictEqual(Object.keys(table).sort(), keys, `${code}: key set differs`);
    for (const key of keys) {
      assert.ok(typeof table[key] === 'string' && table[key].trim() !== '', `${code}.${key} is empty`);
      assert.deepStrictEqual(placeholders(table[key]), placeholders(TABLES.en[key]), `${code}.${key} placeholders`);
    }
  }
});

test('resolveLocale: explicit setting wins; auto takes the first preferred language with a table', () => {
  const { resolveLocale } = i18n;
  assert.strictEqual(resolveLocale('ja', ['ko-KR']), 'ja');
  assert.strictEqual(resolveLocale('auto', ['ko-KR', 'en']), 'ko');
  assert.strictEqual(resolveLocale('auto', ['ar', 'de-AT']), 'de');
  assert.strictEqual(resolveLocale('auto', ['fr-CA']), 'fr');
  assert.strictEqual(resolveLocale('auto', []), 'en');
  assert.strictEqual(resolveLocale('auto', ['ar', 'he']), 'en');
});

test('matchLocale: Chinese by script/region, Portuguese to pt-BR, case-insensitive', () => {
  const { matchLocale } = i18n;
  assert.strictEqual(matchLocale('zh'), 'zh-CN');
  assert.strictEqual(matchLocale('zh-CN'), 'zh-CN');
  assert.strictEqual(matchLocale('zh-SG'), 'zh-CN');
  assert.strictEqual(matchLocale('zh-Hans-CN'), 'zh-CN');
  assert.strictEqual(matchLocale('zh-TW'), 'zh-TW');
  assert.strictEqual(matchLocale('zh-HK'), 'zh-TW');
  assert.strictEqual(matchLocale('zh-Hant'), 'zh-TW');
  assert.strictEqual(matchLocale('pt'), 'pt-BR');
  assert.strictEqual(matchLocale('pt-PT'), 'pt-BR');
  assert.strictEqual(matchLocale('EN-us'), 'en');
  assert.strictEqual(matchLocale('xx'), null);
});

test('normalizeLanguageSetting keeps auto and known codes, else auto', () => {
  const { normalizeLanguageSetting } = i18n;
  assert.strictEqual(normalizeLanguageSetting('auto'), 'auto');
  assert.strictEqual(normalizeLanguageSetting('zh-TW'), 'zh-TW');
  assert.strictEqual(normalizeLanguageSetting('ko'), 'ko');
  assert.strictEqual(normalizeLanguageSetting('xx'), 'auto');
  assert.strictEqual(normalizeLanguageSetting(null), 'auto');
});

test('t() fills placeholders, leaves unknown ones, and follows setLanguage()', () => {
  const { t, setLanguage, getLocale } = i18n;
  setLanguage('en');
  assert.strictEqual(t('status.connecting', { target: 'http://a' }), 'Connecting to http://a …');
  assert.strictEqual(t('status.connecting'), 'Connecting to {target} …');
  setLanguage('ko');
  assert.strictEqual(getLocale(), 'ko');
  assert.strictEqual(t('status.notConnected'), TABLES.ko['status.notConnected']);
  setLanguage('en');
});
