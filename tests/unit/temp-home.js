'use strict';

// For tests that start the native host's local server or an MCP server: gives the
// programs a user folder of their own, so that they neither read nor replace the
// developer's own file (src/nodejs/localServerFile.ts).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-home-'));
Object.assign(process.env, { XDG_DATA_HOME: dir, LOCALAPPDATA: dir, HOME: dir, USERPROFILE: dir });
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
