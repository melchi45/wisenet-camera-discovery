'use strict';

// SRS FR-2.16: the native host's `tcpProbe` command and
// src/shared-v2/modules/networkTest.ts. `npm run test:unit` builds the host.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..', '..');
const HOST_JS = path.join(ROOT, 'build', 'node', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const source = fs.readFileSync(path.join(ROOT, 'src', 'shared-v2', 'modules', 'networkTest.ts'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', 'require', esbuild.transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2020' }).code)(mod, mod.exports, require);
const { OldHostError, portsText, portsToTest, testNetwork } = mod.exports;

/** Sends one command to a fresh host and returns its answer. */
function askHost(message) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOST_JS], { stdio: ['pipe', 'pipe', 'ignore'] });
    let data = Buffer.alloc(0);
    child.once('error', reject);
    child.stdout.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 4 || data.length < 4 + data.readUInt32LE(0)) return;
      child.stdin.end();
      resolve(JSON.parse(data.subarray(4, 4 + data.readUInt32LE(0)).toString('utf8')));
    });
    const body = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    child.stdin.write(Buffer.concat([header, body]));
  });
}

test('host: an open and a closed port, and nothing is sent to the device', async () => {
  let received = 0;
  const server = net.createServer((socket) => socket.on('data', (chunk) => { received += chunk.length; }).on('error', () => {}));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const open = server.address().port;
  const other = net.createServer();
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  const closed = other.address().port;
  await new Promise((resolve) => other.close(resolve));

  const answer = await askHost({ command: 'tcpProbe', requestId: 'r1', host: '127.0.0.1', ports: [open, closed] });
  server.close();
  assert.strictEqual(answer.type, 'tcpProbeResult');
  assert.strictEqual(answer.requestId, 'r1');
  assert.strictEqual(answer.ports[0].state, 'open');
  assert.ok(answer.ports[0].ms >= 0 && answer.ports[0].ms < 1000);
  assert.deepStrictEqual(answer.ports[1], { port: closed, state: 'closed' });
  assert.strictEqual(received, 0);
});

test('host: only private addresses and a few valid ports', async () => {
  const refused = [
    { host: '8.8.8.8', ports: [80] }, { host: 'example.com', ports: [80] }, { host: '127.0.0.1', ports: [] },
    { host: '127.0.0.1', ports: [0] }, { host: '127.0.0.1', ports: ['80'] }, { host: '127.0.0.1', ports: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
  ];
  for (const request of refused) {
    const answer = await askHost({ command: 'tcpProbe', requestId: 'r', ...request });
    assert.strictEqual(answer.type, 'tcpProbeError', JSON.stringify(request));
  }
});

const target = (over) => ({ name: 'CAM', ip: '10.0.0.1', mac: '', port: '80', protocol: 'http', ...over });
const words = { closed: 'Closed', noAnswer: 'No answer' };

test('ports: the usual ones and the listed one, once', () => {
  assert.deepStrictEqual(portsToTest(target()).map(({ port }) => port), [80, 443, 554]);
  assert.deepStrictEqual(portsToTest(target({ port: '4443', protocol: 'https' }))[2], { name: 'HTTPS', port: 4443 });
  assert.strictEqual(portsToTest(target({ port: '' })).length, 3);
});

test('text: per port, or one word when the device is silent', () => {
  assert.strictEqual(portsText(target(), [{ port: 80, state: 'open', ms: 2.6 }, { port: 443, state: 'closed' }, { port: 554, state: 'open', ms: 0.3 }], words),
    'HTTP 80: 3 ms · HTTPS 443: Closed · RTSP 554: <1 ms');
  assert.strictEqual(portsText(target(), [80, 443, 554].map((port) => ({ port, state: 'noAnswer' })), words), 'No answer');
});

test('an old host, a silent host and Stop are told apart', async () => {
  const run = async (probe, abort = false) => {
    const controller = new AbortController();
    const states = [];
    const running = testNetwork([target()], probe, controller.signal, (_target, result) => states.push(result.state), 30);
    if (abort) controller.abort();
    await running;
    return states;
  };
  assert.deepStrictEqual(await run(() => Promise.reject(new OldHostError('unknown command: tcpProbe'))), ['waiting', 'running', 'oldHost']);
  assert.deepStrictEqual(await run(() => new Promise(() => {})), ['waiting', 'running', 'failed']);
  assert.deepStrictEqual(await run(() => new Promise(() => {}), true), ['waiting', 'running', 'stopped']);
});
