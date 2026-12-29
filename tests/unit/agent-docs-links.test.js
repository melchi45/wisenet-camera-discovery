'use strict';

// CLAUDE.md only points to the notes that moved out of it (ROADMAP M3), so a
// renamed file or heading would silently lose them. The MCP guide is linked with README's roadmap.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** The anchor GitHub gives a heading. */
function anchor(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').replace(/ /g, '-');
}

for (const file of ['CLAUDE.md', 'docs/page-notes.md', 'docs/environment-gotchas.md', 'docs/mcp-server.md']) {
  test(`${file}: every relative link has a target`, () => {
    const source = path.join(ROOT, file);
    const broken = [];
    for (const [, link] of fs.readFileSync(source, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const [target, hash] = link.split('#');
      const targetPath = target === '' ? source : path.resolve(path.dirname(source), target);
      if (!fs.existsSync(targetPath)) {
        broken.push(link);
      } else if (hash) {
        const headings = fs.readFileSync(targetPath, 'utf8').split(/\r?\n/).filter((line) => /^#+ /.test(line));
        if (!headings.some((line) => anchor(line.replace(/^#+ /, '')) === hash)) broken.push(link);
      }
    }
    assert.deepStrictEqual(broken, []);
  });
}
