'use strict';

// The npm package's public surface (dist/nodejs/): root require(), types and
// the `wisenet-discover` command (ROADMAP D4, F34). The command runs against a
// fake device on loopback UDP, so no camera or broadcast network is needed.

const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist', 'nodejs');
const { UdpRequest } = require(path.join(DIST, 'sunapi', 'request.js'));
const { toCsv } = require(path.join(DIST, 'csv.js'));
const NMODE = UdpRequest.NMODE;

const DEVICE = {
  nMode: NMODE.DEF_RES_SCAN_EXT,
  chMAC: '00:09:18:AA:BB:CC',
  chIP: '192.168.123.45',
  chSubnetMask: '255.255.255.0',
  chGateway: '192.168.123.1',
  chPassword: 'secret-pw',
  chDeviceName: '=1+1,"x"',
  nHttpPort: 80,
  nHttpMode: 1,
  nHttpsPort: 8443,
};

function bind() {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => resolve(socket));
  });
}

async function freePort() {
  const socket = await bind();
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

function runCli(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(DIST, 'cli.js'), ...args], (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

/** Runs the command against a fake device that answers each request twice. */
async function discoverFake(args) {
  const device = await bind();
  device.on('message', (message, rinfo) => {
    assert.strictEqual(message.readUInt8(0), NMODE.DEF_REQ_SCAN_EXT);
    const reply = new UdpRequest(DEVICE).toBuffer();
    device.send(reply, rinfo.port, rinfo.address);
    device.send(reply, rinfo.port, rinfo.address);
  });
  try {
    return await runCli([
      ...args, '--timeout', '500', '--broadcast', '127.0.0.1',
      '--send-port', String(device.address().port), '--receive-port', String(await freePort()),
    ]);
  } finally {
    device.close();
  }
}

test('requiring the package root gives the API and starts nothing', () => {
  const output = execFileSync(process.execPath, ['-e', `
    const root = require(${JSON.stringify(DIST)});
    const sub = require(${JSON.stringify(path.join(DIST, 'udpDiscovery'))});
    if (root.UDPDiscovery !== sub.UDPDiscovery) throw new Error('different API');
    process.stdout.write(process.getActiveResourcesInfo().filter((r) => /UDP|Timeout/.test(r)).join());
  `], { encoding: 'utf8' });
  assert.strictEqual(output, '');
});

test('package.json points at files that are in the package', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DIST, 'package.json'), 'utf8'));
  for (const file of [pkg.main, pkg.types, pkg.bin['wisenet-discover'], 'udpDiscovery.d.ts']) {
    assert.ok(fs.existsSync(path.join(DIST, file)), file);
  }
  assert.match(fs.readFileSync(path.join(DIST, 'cli.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

test('the types compile in strict mode, cover every export, and reject misuse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-types-'));
  try {
    const exported = Object.keys(require(path.join(DIST, 'udpDiscovery.js')));
    const root = JSON.stringify(DIST.replace(/\\/g, '/'));
    const sub = JSON.stringify(path.join(DIST, 'udpDiscovery').replace(/\\/g, '/'));
    fs.writeFileSync(path.join(dir, 'use.ts'), `
      import { UDPDiscovery, WisenetDevice } from ${root};
      import { ${exported.map((name) => `${name} as _${name}`).join(', ')} } from ${sub};
      export const all = [${exported.map((name) => `_${name}`).join(', ')}];
      const discovery = new UDPDiscovery({ timeout: 100 });
      discovery.on('device', (device) => { const d: WisenetDevice = device; const ip: string = d.chIP; void ip; });
      discovery.on('error', (error) => { const code: string | undefined = error.code; void code; });
      discovery.start();
      // @ts-expect-error unknown event
      discovery.on('devices', () => {});
      // @ts-expect-error wrong option type
      new UDPDiscovery({ timeout: '100' });
    `);
    execFileSync(process.execPath, [
      path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
      '--noEmit', '--strict', '--target', 'ES2022', '--module', 'commonjs', '--moduleResolution', 'node',
      '--typeRoots', path.join(ROOT, 'node_modules', '@types'), '--types', 'node', path.join(dir, 'use.ts'),
    ], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    assert.fail(error.stdout || error.message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('wisenet-discover --json prints each device once, without its password field', async () => {
  const { code, stdout, stderr } = await discoverFake(['--json']);
  assert.strictEqual(code, 0, stderr);
  const devices = JSON.parse(stdout);
  assert.strictEqual(devices.length, 1);
  assert.strictEqual(devices[0].ip, DEVICE.chIP);
  assert.strictEqual(devices[0].protocol, 'https');
  assert.strictEqual(devices[0].url, 'https://192.168.123.45:8443');
  assert.doesNotMatch(stdout + stderr, /secret-pw/);
  assert.match(stderr, /1 device\(s\) found/);
});

test('wisenet-discover --csv quotes cells and neutralizes formulas', async () => {
  const { code, stdout } = await discoverFake(['--csv']);
  assert.strictEqual(code, 0);
  const lines = stdout.split('\r\n');
  assert.strictEqual(lines[0], 'name,ip,mac,subnetMask,gateway,protocol,httpPort,httpsPort,url,rtspUrl');
  assert.ok(lines[1].startsWith(`"'=1+1,""x""",192.168.123.45,00:09:18:AA:BB:CC,`), lines[1]);
  assert.strictEqual(lines[2], '');
});

test('wisenet-discover prints a table by default', async () => {
  const { code, stdout } = await discoverFake([]);
  assert.strictEqual(code, 0);
  assert.match(stdout, /^NAME +IP +MAC +URL\n.*192\.168\.123\.45/);
});

test('wisenet-discover exit codes: 2 for a wrong option, 1 for a network error', async () => {
  for (const args of [['--nope'], ['--json', '--csv'], ['--timeout', 'x'], ['--send-port', '70000'], ['--broadcast', 'lan']]) {
    const result = await runCli(args);
    assert.strictEqual(result.code, 2, args.join(' '));
    assert.strictEqual(result.stdout, '');
  }
  const busy = dgram.createSocket('udp4');
  await new Promise((resolve) => busy.bind(0, '0.0.0.0', resolve));
  const result = await runCli(['--json', '--timeout', '300', '--receive-port', String(busy.address().port)]);
  busy.close();
  assert.strictEqual(result.code, 1);
  assert.strictEqual(result.stdout, '');
});

test('toCsv: empty values, line breaks and no rows', () => {
  assert.strictEqual(toCsv(['a', 'b'], []), 'a,b\r\n');
  assert.strictEqual(toCsv(['a', 'b', 'c'], [[null, 'x\ny', 0]]), 'a,b,c\r\n,"x\ny",0\r\n');
});
