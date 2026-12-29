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

function settingsModule() {
  const { outputFiles } = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'localDiscoveryServerSettings.ts')],
    bundle: true, write: false, format: 'cjs', target: 'es2020', platform: 'neutral', loader: { '.css': 'empty' },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
}

test('the settings that ⚙️ copies have the token only when the host has not written the file', () => {
  const { buildMcpConfig } = settingsModule();
  const copy = (mcp, status = {}) => {
    const text = buildMcpConfig({ state: 'running', port: 50000, mcp, ...status }, 'the-token');
    return text && JSON.parse(text).mcpServers.wisenet;
  };
  const program = { command: 'node', args: ['host.js', '--mcp'] };
  const env = { WISENET_DISCOVERY_TOKEN: 'the-token', WISENET_DISCOVERY_PORT: '50000' };
  assert.deepStrictEqual(copy({ ...program, tokenFile: true }), program);
  assert.deepStrictEqual(copy({ ...program, tokenFile: false }), { ...program, env });
  assert.deepStrictEqual(copy(program), { ...program, env }, 'a host that does not tell about the file');
  assert.strictEqual(copy(undefined), null);
  assert.strictEqual(copy({ ...program, tokenFile: true }, { state: 'starting' }), null);
});

test('the command for Claude Code: one form for all shells, unless the path has a special character', () => {
  const { buildClaudeCommand } = settingsModule();
  const command = (program, args, more = {}) => buildClaudeCommand({ state: 'running', port: 50000, mcp: { command: program, args: [...args, '--mcp'], tokenFile: true, ...more } }, 'the-token');
  const start = 'claude mcp add wisenet --scope user "--" ';
  const host = 'C:\\Wisenet Installer\\native-host\\wisenet-udp-host';
  assert.strictEqual(command(`${host}.exe`, []), `${start}"${host}.exe" --mcp`);
  assert.strictEqual(command('C:\\Program Files\\nodejs\\node.exe', [`${host}.js`]), `${start}"C:\\Program Files\\nodejs\\node.exe" "${host}.js" --mcp`);
  assert.strictEqual(command("D:\\a$b's\\h.exe", []), `${start}'D:\\a$b''s\\h.exe' --mcp`);
  assert.strictEqual(command('/usr/bin/node', ['/opt/my host.js']), `${start}/usr/bin/node "/opt/my host.js" --mcp`);
  assert.strictEqual(command('/opt/a$b\'s/node', []), `${start}'/opt/a$b'\\''s/node' --mcp`);
  assert.strictEqual(command('/n', [], { tokenFile: false }),
    'claude mcp add wisenet --scope user --env WISENET_DISCOVERY_TOKEN=the-token --env WISENET_DISCOVERY_PORT=50000 "--" /n --mcp');
  assert.strictEqual(buildClaudeCommand({ state: 'starting' }, 'the-token'), null);
});

test('bash gives Claude Code the same words', { skip: process.platform === 'win32' && 'no bash' }, () => {
  const { buildClaudeCommand } = settingsModule();
  for (const program of ['/usr/bin/node', "/opt/it's $HOME `x` \\ \"q\"!/node", 'C:\\Users\\a b\\h.exe']) {
    const text = buildClaudeCommand({ state: 'running', port: 1, mcp: { command: program, args: ['--mcp'], tokenFile: true } }, 't');
    const words = require('node:child_process').execFileSync('bash', ['-c', `claude() { printf '%s\\0' "$@"; }; ${text}`], { encoding: 'utf8' }).split('\0');
    assert.deepStrictEqual(words, ['mcp', 'add', 'wisenet', '--scope', 'user', '--', program, '--mcp', '']);
  }
});
