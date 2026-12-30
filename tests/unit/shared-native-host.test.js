'use strict';

// src/common/scripts/sharedNativeHost.ts and its two users (ROADMAP M9,
// docs/native-https-proxy/TC.md TC-16), with a stand-in for the host's port.
// The end shows that the real host fails one request, not all, when an answer
// is larger than Chrome allows (TC-17).

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const { WebSocketServer } = require('ws');

const SCRIPTS = path.join(__dirname, '..', '..', 'src', 'common', 'scripts');
const HOST_JS = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const { outputFiles } = esbuild.buildSync({
  stdin: {
    contents: `export { NativeSunapiClient } from './nativeSunapiClient';
export { createNativeWebSocket } from './nativeWebSocketTransport';`,
    resolveDir: SCRIPTS, loader: 'ts',
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', target: 'es2020',
});

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ports = [];
  const runtime = {
    lastError: undefined,
    connectNative() {
      const port = {
        sent: [], open: true,
        onMessage: { addListener: (listener) => { port.receive = listener; } },
        onDisconnect: { addListener: (listener) => {
          port.end = () => {
            port.open = false;
            runtime.lastError = { message: 'Native host has exited.' };
            listener();
            runtime.lastError = undefined;
          };
        } },
        postMessage(message) {
          if (!port.open) throw new Error('Attempting to use a disconnected port object');
          port.sent.push(message);
        },
        disconnect() { port.open = false; },
      };
      ports.push(port);
      return port;
    },
  };
  const mod = { exports: {} };
  const quiet = { ...console, debug() {}, log() {}, warn() {}, error() {} };
  new Function('module', 'exports', 'require', 'chrome', 'socket', 'console', outputFiles[0].text)(
    mod, mod.exports, require, { runtime }, { HOST_NAME: 'host' }, quiet,
  );
  const client = (ip) => {
    const native = new mod.exports.NativeSunapiClient({ cameraIp: ip, protocol: 'https' });
    const answers = [];
    return { native, answers, get: () => native.get('/x', '', (body) => answers.push(body), (error) => answers.push(error.message)) };
  };
  const stream = (ip) => {
    const ws = mod.exports.createNativeWebSocket(`wss://${ip}/StreamingServer`);
    const events = [];
    ws.onopen = () => events.push('open');
    ws.onmessage = ({ data }) => events.push(Buffer.from(data).toString());
    ws.onerror = ({ reason }) => events.push(`error: ${reason}`);
    ws.onclose = () => events.push('close');
    return { ws, events };
  };
  return { ports, client, stream, tick: (ms) => t.mock.timers.tick(ms) };
}

const idsOf = (port, command) => port.sent.filter((message) => message.command === command).map((message) => message.connectionId ?? message.requestId);

test('several cameras: one process for the requests, one for the streams', (t) => {
  const { ports, client, stream } = setup(t);
  const [a, b] = [client('10.0.0.1'), client('10.0.0.2')];
  a.get();
  b.get();
  const [c, d] = [stream('10.0.0.1'), stream('10.0.0.2')];
  assert.strictEqual(ports.length, 2);
  const [requests, streams] = ports;
  assert.deepStrictEqual(requests.sent.map((message) => message.url), ['https://10.0.0.1/x', 'https://10.0.0.2/x']);

  // Each answer reaches its own camera only, in any order.
  const [idA, idB] = idsOf(requests, 'httpRequest');
  requests.receive({ type: 'httpResponse', requestId: idB, status: 200, body: 'B' });
  requests.receive({ type: 'httpResponse', requestId: 'unknown', status: 200, body: '?' });
  requests.receive({ type: 'error', message: 'without an id' });
  requests.receive({ type: 'httpResponse', requestId: idA, status: 200, body: 'A' });
  assert.deepStrictEqual([a.answers, b.answers], [['A'], ['B']]);
  const [idC, idD] = idsOf(streams, 'wsOpen');
  streams.receive({ type: 'wsOpen', connectionId: idC });
  streams.receive({ type: 'wsOpen', connectionId: idD });
  streams.receive({ type: 'wsMessage', connectionId: idD, data: Buffer.from('video').toString('base64') });
  assert.deepStrictEqual([c.events, d.events], [['open'], ['open', 'video']]);
});

test('closing one camera leaves the others; the process ends 2 s after the last', (t) => {
  const { ports, client, tick } = setup(t);
  const [a, b] = [client('10.0.0.1'), client('10.0.0.2')];
  a.get();
  b.get();
  a.native.close();
  tick(5000);
  assert.strictEqual(ports[0].open, true);
  const [idA, idB] = idsOf(ports[0], 'httpRequest');
  ports[0].receive({ type: 'httpResponse', requestId: idA, status: 200, body: 'late' });
  ports[0].receive({ type: 'httpResponse', requestId: idB, status: 200, body: 'B' });
  assert.deepStrictEqual([a.answers, b.answers], [[], ['B']]);

  // Kept without a request in progress, and by a next camera that comes in time.
  tick(60000);
  assert.strictEqual(ports[0].open, true);
  b.native.close();
  tick(1500);
  const c = client('10.0.0.3');
  c.get();
  tick(5000);
  assert.deepStrictEqual([ports.length, ports[0].open], [1, true]);
  c.native.close();
  tick(1999);
  assert.strictEqual(ports[0].open, true);
  tick(1);
  assert.strictEqual(ports[0].open, false);

  // A closed client's late request does not keep a process for good.
  c.get();
  assert.strictEqual(ports.length, 2);
  ports[1].receive({ type: 'httpResponse', requestId: idsOf(ports[1], 'httpRequest')[0], status: 200, body: 'C' });
  tick(2000);
  assert.deepStrictEqual([c.answers, ports[1].open], [['C'], false]);
});

test('a stream that gives up closes its own connection in the host', (t) => {
  const { ports, stream, tick } = setup(t);
  const playing = stream('10.0.0.1');
  const [first] = idsOf(ports[0], 'wsOpen');
  ports[0].receive({ type: 'wsOpen', connectionId: first });
  const silent = stream('10.0.0.2');
  const [, second] = idsOf(ports[0], 'wsOpen');
  tick(15000);
  assert.match(silent.events[0], /^error: native host did not open/);
  assert.strictEqual(silent.events[1], 'close');
  assert.deepStrictEqual(idsOf(ports[0], 'wsClose'), [second]);
  ports[0].receive({ type: 'wsOpen', connectionId: second }); // too late
  assert.strictEqual(silent.events.length, 2);
  assert.deepStrictEqual([ports[0].open, playing.events], [true, ['open']]);

  playing.ws.close();
  assert.deepStrictEqual(idsOf(ports[0], 'wsClose'), [second, first]);
  ports[0].receive({ type: 'wsClose', connectionId: first, code: 1000 });
  assert.deepStrictEqual(playing.events, ['open', 'close']);
  tick(2000);
  assert.strictEqual(ports[0].open, false);
});

test('when the process ends, everybody hears it, and all share the next one', (t) => {
  const { ports, client, stream, tick } = setup(t);
  const [a, b] = [client('10.0.0.1'), client('10.0.0.2')];
  a.get();
  b.get();
  const again = [];
  const streams = [stream('10.0.0.1'), stream('10.0.0.2'), stream('10.0.0.3')];
  // The first one tries again at once, inside the event; the second one throws.
  const { onclose } = streams[0].ws;
  streams[0].ws.onclose = (event) => { onclose(event); again.push(stream('10.0.0.1')); };
  streams[1].ws.onerror = () => { throw new Error('a listener fails'); };

  ports[1].end();
  assert.deepStrictEqual(streams[0].events, ['error: Native host has exited.', 'close']);
  assert.deepStrictEqual(streams[2].events, ['error: Native host has exited.', 'close']);
  assert.deepStrictEqual([a.answers, ports[0].open], [[], true]); // the logins go on
  streams[2].ws.send('x'); // does not start a process
  again.push(stream('10.0.0.3'));
  assert.strictEqual(ports.length, 3);
  assert.strictEqual(idsOf(ports[2], 'wsOpen').length, 2);
  tick(5000);
  assert.strictEqual(ports[2].open, true);

  ports[0].end();
  assert.deepStrictEqual([a.answers, b.answers], [['Native host has exited.'], ['Native host has exited.']]);
  a.get();
  b.get();
  assert.deepStrictEqual([ports.length, idsOf(ports[3], 'httpRequest').length], [4, 2]);
});

test('the real host fails only the request or stream with more than 1 MB', async () => {
  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((req, res) => res.end('x'.repeat(req.url === '/large' ? 1024 * 1024 : 1000)));
  server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on('message', (data) => ws.send(Buffer.alloc(Number(data.toString()))));
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `127.0.0.1:${server.address().port}`;
  const host = spawn(process.execPath, [HOST_JS], { stdio: ['pipe', 'pipe', 'ignore'] });
  const answers = [];
  const arrived = new EventEmitter();
  let buffer = Buffer.alloc(0);
  host.stdout.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
      const size = buffer.readUInt32LE(0);
      assert.ok(size <= 1024 * 1024, `a message of ${size} bytes`);
      answers.push(JSON.parse(buffer.subarray(4, 4 + size).toString()));
      buffer = buffer.subarray(4 + size);
    }
    arrived.emit('data');
  });
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    host.stdin.write(Buffer.concat([header, body]));
  };
  const answer = async (type, id) => {
    for (;;) {
      const found = answers.find((one) => one.type === type && (one.requestId ?? one.connectionId) === id);
      if (found) return found;
      await once(arrived, 'data', { signal: AbortSignal.timeout(5000) });
    }
  };
  const say = (connectionId, text) => send({ command: 'wsSend', connectionId, data: Buffer.from(text).toString('base64') });
  try {
    send({ command: 'httpRequest', requestId: 'large', url: `http://${base}/large` });
    send({ command: 'httpRequest', requestId: 'small', url: `http://${base}/small` });
    assert.match((await answer('httpError', 'large')).message, /larger than Chrome allows/);
    assert.strictEqual((await answer('httpResponse', 'small')).body.length, 1000);

    for (const id of ['one', 'two']) send({ command: 'wsOpen', connectionId: id, url: `ws://${base}/` });
    await Promise.all([answer('wsOpen', 'one'), answer('wsOpen', 'two')]);
    say('one', String(1024 * 1024));
    assert.match((await answer('wsError', 'one')).message, /larger than Chrome allows/);
    await answer('wsClose', 'one');
    say('two', '10');
    assert.strictEqual(Buffer.from((await answer('wsMessage', 'two')).data, 'base64').length, 10);
  } finally {
    host.kill();
    server.close();
    server.closeAllConnections();
    wss.clients.forEach((ws) => ws.terminate());
  }
});
