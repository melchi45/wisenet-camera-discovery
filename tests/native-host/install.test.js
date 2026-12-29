'use strict';

// The path a user takes to get discovery working, on the current OS: run the
// built install script, start the host the way the browser does (from the
// registered manifest), run the uninstall script (ROADMAP M6).
//
// Needs `npm run build` first (dist/chrome-extension/native-host/). The scripts
// write where the browsers look. macOS/Linux: under $HOME, which points at a
// temporary directory here. Windows: the real HKCU and %LOCALAPPDATA%, so
// there it only runs in CI -- on a developer's PC it would unregister the host
// their browser uses.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const HOST_NAME = 'com.wisenet.ipinstaller';
const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const WINDOWS = process.platform === 'win32';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-home-'));
const env = { ...process.env, ...(WINDOWS ? {} : { HOME: home }) };
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

// The extension as a user extracts it: outside the repository, where the host
// can't find the repository's node_modules. Run from dist/, a package missing
// from the release zip goes unnoticed (`ws` was missing up to v1.3.5).
const installed = path.join(home, 'extension');
fs.cpSync(path.join(__dirname, '..', '..', 'dist', 'chrome-extension'), installed, { recursive: true });
delete env.NODE_PATH;
const HOST_DIR = path.join(installed, 'native-host');

// `npm run build:native-host-exe` adds the executable, and the install scripts
// then prefer it. CI runs this file without it and again with it.
const EXECUTABLE = path.join(HOST_DIR, WINDOWS ? 'wisenet-udp-host.exe' : 'wisenet-udp-host');
const WITH_EXECUTABLE = fs.existsSync(EXECUTABLE);
const LAUNCHER = path.join(HOST_DIR, WINDOWS ? 'wisenet-udp-host.bat' : 'wisenet-udp-host.js');

/** The environment the browser gives the host. The executable must not find a Node.js. */
function hostEnv() {
  if (!WITH_EXECUTABLE) return env;
  return Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== 'PATH'));
}

function runScript(name, ...args) {
  // Windows PowerShell 5.1, the one README.md's command starts.
  return WINDOWS
    ? execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HOST_DIR, `${name}.ps1`), ...args], { env, encoding: 'utf8' })
    : execFileSync('sh', [path.join(HOST_DIR, `${name}.sh`), ...args], { env, encoding: 'utf8' });
}

/** What a user double-clicks; `pause` gets its key press from the closed stdin. */
function doubleClick(name) {
  return execFileSync('cmd.exe', ['/d', '/s', '/c', `""${path.join(HOST_DIR, `${name}.cmd`)}""`], { env, encoding: 'utf8', input: '', windowsVerbatimArguments: true });
}

/** The extension ID Chrome derives from the manifest's "key". */
function builtExtensionId() {
  const { key } = JSON.parse(fs.readFileSync(path.join(installed, 'manifest.json'), 'utf8'));
  const hash = crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

function readManifest(file) {
  // Windows PowerShell's UTF8 encoding writes a BOM.
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/** Where Chrome and Edge find the manifest; null for one not registered. */
function registeredManifests() {
  if (WINDOWS) {
    return ['Google\\Chrome', 'Microsoft\\Edge'].map((browser) => {
      try {
        const out = execFileSync('reg', ['query', `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${HOST_NAME}`, '/ve'], { encoding: 'utf8', stdio: 'pipe' });
        return out.match(/REG_SZ\s+(.+?)\s*$/m)[1];
      } catch {
        return null;
      }
    });
  }
  const base = process.platform === 'darwin'
    ? ['Library/Application Support/Google/Chrome', 'Library/Application Support/Microsoft Edge']
    : ['.config/google-chrome', '.config/microsoft-edge'];
  return base
    .map((dir) => path.join(home, dir, 'NativeMessagingHosts', `${HOST_NAME}.json`))
    .map((file) => (fs.existsSync(file) ? file : null));
}

/** Starts the registered command as the browser does and exchanges one message. */
function askHost(command) {
  return new Promise((resolve, reject) => {
    // What Chrome passes on Windows; the host must not take it for a Node.js option.
    const args = [`chrome-extension://${EXTENSION_ID}/`, '--parent-window=0'];
    // Chrome starts a .bat host through cmd.exe.
    const child = command.endsWith('.bat')
      ? spawn('cmd.exe', ['/d', '/s', '/c', `""${command}" ${args.join(' ')}"`], { env: hostEnv(), windowsVerbatimArguments: true })
      : spawn(command, args, { env: hostEnv() });
    let output = Buffer.alloc(0);
    let errors = '';
    const timer = setTimeout(() => finish(new Error(`no answer from the host: ${errors}`)), 15000);
    function finish(error, message) {
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const finish = () => (error ? reject(error) : resolve(message));
      child.once('exit', finish);
      child.stdin.end(); // the browser closing the port; the host must exit by itself
      if (child.exitCode !== null) finish();
    }
    child.on('error', reject);
    child.on('exit', (code) => finish(new Error(`the host exited with ${code}: ${errors}`)));
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.stdout.on('data', (chunk) => {
      output = Buffer.concat([output, chunk]);
      if (output.length >= 4 && output.length >= 4 + output.readUInt32LE(0)) {
        finish(null, JSON.parse(output.subarray(4, 4 + output.readUInt32LE(0)).toString('utf8')));
      }
    });
    const body = Buffer.from(JSON.stringify({ command: 'discoveryServerStart', port: 0, allowedOrigins: [], token: 'install-test-token-0123456789' }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    child.stdin.write(Buffer.concat([header, body]));
  });
}

test(`install, start from the manifest, uninstall (${WITH_EXECUTABLE ? 'executable, no Node.js in PATH' : 'Node.js launcher'})`, { skip: WINDOWS && !process.env.CI && 'changes the real registry; CI only', timeout: 90000 }, async () => {
  runScript('install-host', EXTENSION_ID);

  const manifests = registeredManifests();
  assert.ok(manifests.every((file) => file !== null), `not registered for both browsers: ${manifests}`);
  for (const file of manifests) {
    const manifest = readManifest(file);
    assert.strictEqual(manifest.name, HOST_NAME);
    assert.strictEqual(manifest.type, 'stdio');
    // .native: the runner's temp folder has a short name (RUNNER~1) and a long one.
    assert.strictEqual(fs.realpathSync.native(manifest.path), fs.realpathSync.native(WITH_EXECUTABLE ? EXECUTABLE : LAUNCHER));
    assert.deepStrictEqual(manifest.allowed_origins, [`chrome-extension://${EXTENSION_ID}/`]);
    const answer = await askHost(manifest.path);
    assert.strictEqual(answer.type, 'discoveryServerStarted', JSON.stringify(answer));
    // How an AI app starts it (⚙️ Settings copies this).
    assert.deepStrictEqual(answer.mcp.args.slice(-1), ['--mcp']);
    const program = WITH_EXECUTABLE ? answer.mcp.command : answer.mcp.args[0];
    assert.strictEqual(fs.realpathSync.native(program), fs.realpathSync.native(WITH_EXECUTABLE ? EXECUTABLE : path.join(HOST_DIR, 'wisenet-udp-host.js')));
    assert.strictEqual(answer.mcp.args.length, WITH_EXECUTABLE ? 1 : 2);
  }

  runScript('uninstall-host');
  assert.deepStrictEqual(registeredManifests(), [null, null]);
  assert.ok(manifests.every((file) => !fs.existsSync(file)));
  assert.match(runScript('uninstall-host'), /Not found/, 'a second run is harmless');
});

test('install without an extension ID registers this extension', { skip: WINDOWS && !process.env.CI && 'changes the real registry; CI only', timeout: 60000 }, () => {
  if (WINDOWS) doubleClick('install-host');
  else runScript('install-host');
  for (const file of registeredManifests()) {
    assert.ok(file, 'not registered for both browsers');
    assert.deepStrictEqual(readManifest(file).allowed_origins, [`chrome-extension://${builtExtensionId()}/`]);
  }

  if (WINDOWS) doubleClick('uninstall-host');
  else runScript('uninstall-host');
  assert.deepStrictEqual(registeredManifests(), [null, null]);
});

test(`the same program as an MCP server (${WITH_EXECUTABLE ? 'executable' : 'Node.js'})`, { timeout: 30000 }, async () => {
  const [command, args] = WITH_EXECUTABLE ? [EXECUTABLE, []] : [process.execPath, [path.join(HOST_DIR, 'wisenet-udp-host.js')]];
  const child = spawn(command, [...args, '--mcp'], { env: hostEnv() });
  const line = await new Promise((resolve, reject) => {
    let output = '';
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`exited with ${code}`)));
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.includes('\n')) resolve(output.split('\n')[0]);
    });
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
  });
  child.removeAllListeners('exit');
  const { serverInfo } = JSON.parse(line).result;
  assert.strictEqual(serverInfo.version, require('../../package.json').version);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.stdin.end();
  assert.strictEqual(await exited, 0);
});
