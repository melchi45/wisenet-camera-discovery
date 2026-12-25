'use strict';

// MEMORY.md is only an index of docs/memory/*.md (ROADMAP M3); an entry that
// is missing from it would never be found.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const MEMORY_DIR = path.join(ROOT, 'docs', 'memory');

/** The anchor GitHub gives a heading. */
function anchor(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').replace(/ /g, '-');
}

test('MEMORY.md lists every entry of docs/memory/, and nothing else', () => {
  const expected = [];
  for (const file of fs.readdirSync(MEMORY_DIR).sort()) {
    let inCode = false;
    for (const line of fs.readFileSync(path.join(MEMORY_DIR, file), 'utf8').split(/\r?\n/)) {
      if (line.startsWith('```')) inCode = !inCode;
      if (!inCode && line.startsWith('## ')) {
        expected.push(`- [${line.slice(3)}](docs/memory/${file}#${anchor(line.slice(3))})`);
      }
    }
  }
  const listed = fs.readFileSync(path.join(ROOT, 'MEMORY.md'), 'utf8').split(/\r?\n/).filter((line) => line.startsWith('- ['));
  assert.ok(expected.length > 0);
  assert.deepStrictEqual(listed.sort(), expected.sort());
});
