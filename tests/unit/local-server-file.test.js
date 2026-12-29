'use strict';

// docs/local-ws-discovery-server/ FR-6: the file that gives an MCP server the
// port and token of the extension's local server.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DIST = path.join(__dirname, '..', '..', 'dist', 'nodejs');
const { localServerFile, writeLocalServer, readLocalServer, removeLocalServer } = require(path.join(DIST, 'localServerFile.js'));
const { McpDevices } = require(path.join(DIST, 'mcpDevices.js'));

const FILE = localServerFile();
const FIRST = { port: 47711, token: 'first' };
const SECOND = { port: 47712, token: 'second' };

test('written, replaced, and removed only by the server that wrote it', () => {
  assert.strictEqual(readLocalServer(), null);
  removeLocalServer(FIRST); // nothing there: no error
  writeLocalServer(FIRST);
  assert.deepStrictEqual(readLocalServer(), FIRST);
  writeLocalServer(SECOND);
  removeLocalServer(FIRST);
  assert.deepStrictEqual(readLocalServer(), SECOND);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(FILE)), [path.basename(FILE)], 'no draft is left');
  removeLocalServer(SECOND);
  assert.strictEqual(fs.existsSync(FILE), false);
});

test('only the user can read it', { skip: process.platform === 'win32' && 'the folder has the user\'s own access list' }, () => {
  fs.writeFileSync(FILE, '{}', { mode: 0o644 });
  writeLocalServer(FIRST);
  assert.strictEqual(fs.statSync(FILE).mode & 0o777, 0o600);
  removeLocalServer(FIRST);
});

test('a file that cannot be used counts as none', () => {
  for (const text of ['', '{', 'null', '[]', '{"port":47711}', '{"port":47711,"token":""}', '{"port":47711,"token":5}', '{"port":0,"token":"x"}', '{"port":"47711","token":"x"}', '{"port":65536,"token":"x"}']) {
    fs.writeFileSync(FILE, text);
    assert.strictEqual(readLocalServer(), null, text);
  }
  fs.rmSync(FILE);
});

test('a token in the settings is used instead of the file', () => {
  const localServer = () => SECOND;
  assert.deepStrictEqual(new McpDevices({ token: 'own', port: 50000, localServer }).server(), { token: 'own', port: 50000 });
  assert.deepStrictEqual(new McpDevices({ token: '', port: 50000, localServer }).server(), SECOND);
  assert.strictEqual(new McpDevices({}).server(), null);
});
