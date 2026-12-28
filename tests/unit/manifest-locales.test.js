'use strict';

// src/chrome-extension/_locales/ (docs/i18n-component/SRS.md FR-13). Chrome refuses to load
// an extension with a broken file here.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'src', 'chrome-extension', '_locales');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'chrome-extension', 'manifest.json'), 'utf8'));
const read = (locale) => JSON.parse(fs.readFileSync(path.join(DIR, locale, 'messages.json'), 'utf8'));

test('the same languages as the page', () => {
  const page = fs.readdirSync(path.join(ROOT, 'src', 'component', 'i18n', 'messages'))
    .filter((file) => file !== 'index.ts').map((file) => file.replace(/\.ts$/, '').replace('-', '_'));
  assert.deepStrictEqual(fs.readdirSync(DIR).sort(), page.sort());
  assert.ok(page.includes(manifest.default_locale));
});

test('every language has every text, and the description fits', () => {
  const keys = Object.keys(read(manifest.default_locale)).sort();
  assert.ok(keys.includes(manifest.description.match(/^__MSG_(\w+)__$/)[1]));
  for (const locale of fs.readdirSync(DIR)) {
    const messages = read(locale);
    assert.deepStrictEqual(Object.keys(messages).sort(), keys, locale);
    for (const key of keys) assert.ok(messages[key].message.trim() !== '', `${locale} ${key}`);
    assert.ok(messages.description.message.length <= 132, `${locale}: Chrome allows 132 characters`);
  }
});
