'use strict';

// Native messaging host WebSocket proxy -- Digest auth + text frames
// (docs/native-https-proxy/DESIGN.md v1.2, window-ui SRS FR-8.15,
// docs/window-ui/TC.md TC-61).
//
// Spawns the real compiled host (build/node/chrome-extension/native-host/
// wisenet-udp-host.js -- `npm run test:unit` builds it first) and drives it
// over the Chrome native messaging framing (4-byte little-endian length +
// UTF-8 JSON) against a local `ws` server on 127.0.0.1 that, like a SUNAPI
// device's /ws/datastream, answers the upgrade with 401 + a Digest challenge.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WebSocketServer } = require('ws');

const HOST_JS = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const USER = 'admin';
const PASS = 'test-only-password';
const REALM = 'unit-test-realm';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function parseDigest(header) {
  const out = {};
  header.replace(/^Digest\s+/i, '').replace(/(\w+)=("([^"]*)"|[^,]+)/g, (_, k, v, q) => { out[k] = q !== undefined ? q : v.trim(); });
  return out;
}

/** A Digest-protected WebSocket echo-ish server mimicking /ws/datastream. */
function startDigestWsServer() {
  const nonce = crypto.randomBytes(8).toString('hex');
  const seen = { attempts: 0, authorized: 0, frames: [] };
  const server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    seen.attempts++;
    const auth = req.headers.authorization;
    let ok = false;
    if (auth && /^Digest /i.test(auth)) {
      const p = parseDigest(auth);
      const ha1 = md5(`${p.username}:${REALM}:${PASS}`);
      const ha2 = md5(`GET:${p.uri}`);
      const expected = md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`);
      ok = p.username === USER && p.nonce === nonce && p.uri === '/ws/datastream' && p.response === expected;
    }
    if (!ok) {
      socket.end(`HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Digest qop="auth", realm="${REALM}", nonce="${nonce}"\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    seen.authorized++;
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data, isBinary) => {
        seen.frames.push({ text: data.toString(), isBinary });
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { subscription_id: 3 } }));
      });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, wss, seen, port: server.address().port })));
}

/** Spawns the host and returns helpers speaking native messaging framing. */
function startHost() {
  const child = spawn(process.execPath, [HOST_JS], { stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [];
  const waiters = [];
  let buf = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'));
      buf = buf.subarray(4 + len);
      messages.push(msg);
      waiters.slice().forEach((w) => w());
    }
  });
  const send = (obj) => {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    child.stdin.write(Buffer.concat([header, body]));
  };
  const waitFor = (pred, ms = 5000) => new Promise((resolve, reject) => {
    const check = () => {
      const found = messages.find(pred);
      if (found) { cleanup(); resolve(found); }
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('timed out; got ' + JSON.stringify(messages))); }, ms);
    const cleanup = () => { clearTimeout(timer); const i = waiters.indexOf(check); if (i >= 0) waiters.splice(i, 1); };
    waiters.push(check);
    check();
  });
  const stop = () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); setTimeout(() => child.kill(), 1000); });
  return { send, waitFor, stop, messages };
}

test('wsOpen with credentials answers a 401 Digest upgrade; string data goes out as a TEXT frame', async () => {
  const srv = await startDigestWsServer();
  const host = startHost();
  try {
    const url = `ws://127.0.0.1:${srv.port}/ws/datastream`;
    host.send({ command: 'wsOpen', connectionId: 'c1', url, username: USER, password: PASS });
    await host.waitFor((m) => m.connectionId === 'c1' && (m.type === 'wsOpen' || m.type === 'wsError'));
    assert.ok(host.messages.some((m) => m.type === 'wsOpen' && m.connectionId === 'c1'), JSON.stringify(host.messages));
    assert.strictEqual(srv.seen.attempts, 2, 'one unauthenticated attempt + one Digest retry');
    assert.strictEqual(srv.seen.authorized, 1);

    const rpc = JSON.stringify({ jsonrpc: '2.0', method: 'get_sip_call_status', params: { req_type: 'start' }, id: 1 });
    host.send({ command: 'wsSend', connectionId: 'c1', data: Buffer.from(rpc).toString('base64'), binary: false });
    const reply = await host.waitFor((m) => m.type === 'wsMessage' && m.connectionId === 'c1');
    assert.deepStrictEqual(JSON.parse(Buffer.from(reply.data, 'base64').toString('utf8')).result, { subscription_id: 3 });
    assert.deepStrictEqual(srv.seen.frames[0], { text: rpc, isBinary: false });

    // Default (no `binary` field) stays binary -- the RTSP stream's contract.
    host.send({ command: 'wsSend', connectionId: 'c1', data: Buffer.from('rtsp-bytes').toString('base64') });
    await host.waitFor(() => srv.seen.frames.length >= 2);
    assert.strictEqual(srv.seen.frames[1].isBinary, true);

    host.send({ command: 'wsClose', connectionId: 'c1' });
    await host.waitFor((m) => m.type === 'wsClose' && m.connectionId === 'c1');
  } finally {
    await host.stop();
    srv.wss.close();
    srv.server.close();
  }
});

test('wrong password: exactly one Digest retry, then wsError (no retry loop)', async () => {
  const srv = await startDigestWsServer();
  const host = startHost();
  try {
    host.send({ command: 'wsOpen', connectionId: 'c2', url: `ws://127.0.0.1:${srv.port}/ws/datastream`, username: USER, password: 'wrong' });
    const err = await host.waitFor((m) => m.connectionId === 'c2' && m.type === 'wsError');
    assert.match(err.message, /401/);
    assert.strictEqual(srv.seen.attempts, 2);
    assert.strictEqual(srv.seen.authorized, 0);
  } finally {
    await host.stop();
    srv.wss.close();
    srv.server.close();
  }
});

test('no credentials (the RTSP stream path): a 401 is reported, never retried', async () => {
  const srv = await startDigestWsServer();
  const host = startHost();
  try {
    host.send({ command: 'wsOpen', connectionId: 'c3', url: `ws://127.0.0.1:${srv.port}/ws/datastream` });
    const err = await host.waitFor((m) => m.connectionId === 'c3' && m.type === 'wsError');
    assert.match(err.message, /401/);
    assert.strictEqual(srv.seen.attempts, 1);
  } finally {
    await host.stop();
    srv.wss.close();
    srv.server.close();
  }
});
