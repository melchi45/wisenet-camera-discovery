'use strict';

// src/shared-v2/modules/fixedOffsetTime.ts replaced `moment` in the shipped
// page (ROADMAP M4): same results as `moment`, which src/shared/ still uses.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const moment = require('moment');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'fixedOffsetTime.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { offsetToMinutes, formatAtOffset, wallClockToInstant } = mod.exports;

// Every offset of the page's Time Zone list shapes, whole hours and not.
const OFFSETS = ['+00:00', '+09:00', '-12:00', '+13:00', '-03:30', '+05:45', '+09:30'];
const FORMATS = ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD[T]HH:mm:ss[Z]', 'MM-DD HH:mm:ss', 'HH:mm', 'MM-DD'];

test('formats and parses like moment across a leap year and its ends', () => {
  const start = Date.UTC(2023, 11, 30);
  for (let i = 0; i < 1500; i++) {
    const date = new Date(start + i * (6 * 3600 + 11 * 60 + 17) * 1000);
    for (const offset of OFFSETS) {
      for (const format of FORMATS) {
        assert.strictEqual(formatAtOffset(date, offset, format), moment(date).utcOffset(offset).format(format));
      }
      const wall = formatAtOffset(date, offset, 'YYYY-MM-DD HH:mm:ss');
      assert.strictEqual(wallClockToInstant(wall, offset).getTime(), date.getTime());
      assert.strictEqual(moment(wall + offset, 'YYYY-MM-DD HH:mm:ssZ', true).valueOf(), date.getTime());
    }
  }
});

test('offsets, midnight as 24:00:00, and text that is no date', () => {
  for (const offset of [...OFFSETS, 'Z']) assert.strictEqual(offsetToMinutes(offset), moment().utcOffset(offset === 'Z' ? 0 : offset).utcOffset());
  assert.strictEqual(wallClockToInstant('2026-12-16 24:00:00', '+09:00').toISOString(), '2026-12-16T15:00:00.000Z');
  assert.strictEqual(wallClockToInstant('2026-12-16T12:30', 'Z').toISOString(), '2026-12-16T12:30:00.000Z');
  for (const text of ['', '2026-02-30 00:00:00', '2026-13-01 00:00:00', '2026-12-16 25:00:00', '2026-12-16 24:00:01', '2026-12-16']) {
    assert.strictEqual(wallClockToInstant(text, '+09:00'), null, text);
    assert.strictEqual(moment(text + '+09:00', 'YYYY-MM-DD HH:mm:ssZ', true).isValid(), false, text);
  }
});
