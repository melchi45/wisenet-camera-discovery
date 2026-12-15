'use strict';

// SRS FR-8.15 (docs/window-ui/SRS.md) -- SipCallStatusChannel, the DOM-free
// core of the SIP call status WebSocket DataStream subscription
// (src/shared-v2/modules/sipCallStatusChannel.ts). See docs/window-ui/TC.md
// TC-60.
//
// The module is TypeScript with no imports; it is transpiled in-memory with
// esbuild (already installed as Vite's own dependency) so this test needs no
// build step of its own.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadChannelModule() {
  const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'sipCallStatusChannel.ts');
  const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

const { SipCallStatusChannel, buildSipDataStreamUrl, SIP_SUBSCRIBE_TIMEOUT_MS } = loadChannelModule();

class FakeSocket {
  constructor(url, auth) {
    this.url = url;
    this.auth = auth;
    this.sent = [];
    this.closed = false;
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
  }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
  // test helpers
  open() { this.onopen && this.onopen({}); }
  receive(obj) { this.onmessage && this.onmessage({ data: new TextEncoder().encode(JSON.stringify(obj)).buffer }); }
  drop(code = 1006, reason = 'gone') { this.onclose && this.onclose({ code, reason }); }
}

function setup({ sipSupported = true, polling = true } = {}) {
  const calls = { pollingStop: 0, pollingStart: 0, statuses: [], sockets: [], timers: [] };
  let supported = sipSupported;
  const deps = {
    openSocket: (url, auth) => { const s = new FakeSocket(url, auth); calls.sockets.push(s); return s; },
    polling: polling ? { stop: () => calls.pollingStop++, start: () => calls.pollingStart++ } : null,
    isSipSupported: () => supported,
    onStatus: (c, t, d) => calls.statuses.push([c, t, d.CallStateCode]),
    setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; calls.timers.push(h); return h; },
    clearTimeout: (h) => { h.cleared = true; },
  };
  return { channel: new SipCallStatusChannel(deps), calls, setSupported: (v) => { supported = v; } };
}

const URL = 'wss://192.168.44.32/ws/datastream';
const AUTH = { username: 'u', password: 'p' };
const subscribe = (s, id = 7) => { s.open(); s.receive({ jsonrpc: '2.0', id: 1, result: { subscription_id: id } }); };
const push = (s, CallState, TestCallState = 'Idle', CallStateCode = 0) =>
  s.receive({ jsonrpc: '2.0', method: 'get_sip_call_status', params: { subscription_id: 7, data: { CallState, TestCallState, CallStateCode } } });

test('buildSipDataStreamUrl: scheme from http/https, default ports omitted', () => {
  assert.strictEqual(buildSipDataStreamUrl({ host: '192.168.44.32', port: '80', secure: false }), 'ws://192.168.44.32/ws/datastream');
  assert.strictEqual(buildSipDataStreamUrl({ host: '192.168.44.33', port: '443', secure: true }), 'wss://192.168.44.33/ws/datastream');
  assert.strictEqual(buildSipDataStreamUrl({ host: '10.0.0.5', port: 8443, secure: true }), 'wss://10.0.0.5:8443/ws/datastream');
  assert.strictEqual(buildSipDataStreamUrl({ host: '10.0.0.5', port: '', secure: false }), 'ws://10.0.0.5/ws/datastream');
  assert.strictEqual(buildSipDataStreamUrl({ host: '', port: '80', secure: false }), null);
});

test('non-SIP model (Network/Support/SIP false): no socket is opened, polling untouched', () => {
  const { channel, calls } = setup({ sipSupported: false });
  assert.strictEqual(channel.start(URL, AUTH), false);
  assert.strictEqual(calls.sockets.length, 0);
  assert.strictEqual(calls.pollingStop + calls.pollingStart, 0);
  assert.strictEqual(channel.phase, 'idle');
});

test('no pausable polling (package without stop/startSipCallPolling): no socket is opened', () => {
  const { channel, calls } = setup({ polling: false });
  assert.strictEqual(channel.start(URL, AUTH), false);
  assert.strictEqual(calls.sockets.length, 0);
});

test('subscribe: sends start, stops polling only after subscription_id, de-duplicates pushes', () => {
  const { channel, calls } = setup();
  assert.strictEqual(channel.start(URL, AUTH), true);
  const s = calls.sockets[0];
  assert.strictEqual(s.url, URL);
  assert.deepStrictEqual(s.auth, AUTH);
  s.open();
  assert.deepStrictEqual(s.sent[0], { jsonrpc: '2.0', method: 'get_sip_call_status', params: { req_type: 'start' }, id: 1 });
  assert.strictEqual(calls.pollingStop, 0, 'polling must keep running until the subscription is confirmed');
  assert.strictEqual(channel.phase, 'connecting');

  s.receive({ jsonrpc: '2.0', id: 1, result: { subscription_id: 7 } });
  assert.strictEqual(calls.pollingStop, 1);
  assert.strictEqual(channel.phase, 'subscribed');
  assert.ok(calls.timers[0].cleared, 'subscribe timeout cleared');

  push(s, 'Idle');
  push(s, 'Idle');
  push(s, 'Ringing', 'Idle', 180);
  push(s, 'Ringing', 'Idle', 180);
  push(s, 'Call', 'Idle', 200);
  assert.deepStrictEqual(calls.statuses, [['Idle', 'Idle', 0], ['Ringing', 'Idle', 180], ['Call', 'Idle', 200]]);
});

test('start rejected (-32601 Method not found, older firmware): falls back WITHOUT ever stopping polling', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  const s = calls.sockets[0];
  s.open();
  s.receive({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
  assert.strictEqual(calls.pollingStop, 0);
  assert.strictEqual(calls.pollingStart, 0);
  assert.ok(s.closed);
  assert.strictEqual(channel.phase, 'idle');
});

test('connect failure before subscription (401 / no native host): polling untouched', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  calls.sockets[0].onerror({ code: 1006, reason: 'Unexpected server response: 401' });
  assert.strictEqual(calls.pollingStop + calls.pollingStart, 0);
  assert.strictEqual(channel.phase, 'idle');
});

test('no start response within the timeout: falls back, polling untouched', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  calls.sockets[0].open();
  assert.strictEqual(calls.timers[0].ms, SIP_SUBSCRIBE_TIMEOUT_MS);
  calls.timers[0].fn();
  assert.strictEqual(calls.pollingStop + calls.pollingStart, 0);
  assert.ok(calls.sockets[0].closed);
  assert.strictEqual(channel.phase, 'idle');
});

test('socket drops after subscription: polling is restarted', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  subscribe(calls.sockets[0]);
  calls.sockets[0].drop();
  assert.strictEqual(calls.pollingStop, 1);
  assert.strictEqual(calls.pollingStart, 1);
  assert.strictEqual(channel.phase, 'idle');
});

test('socket drops after subscription but the model is no longer SIP-capable: polling stays off', () => {
  const { channel, calls, setSupported } = setup();
  channel.start(URL, AUTH);
  subscribe(calls.sockets[0]);
  setSupported(false);
  calls.sockets[0].drop();
  assert.strictEqual(calls.pollingStart, 0);
});

test('SIP support gone before the start answer: does not take over polling', () => {
  const { channel, calls, setSupported } = setup();
  channel.start(URL, AUTH);
  calls.sockets[0].open();
  setSupported(false);
  calls.sockets[0].receive({ jsonrpc: '2.0', id: 1, result: { subscription_id: 7 } });
  assert.strictEqual(calls.pollingStop, 0);
  assert.strictEqual(channel.phase, 'idle');
});

test('stop() (teardown): sends req_type stop with the subscription_id, closes, never restarts polling', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  const s = calls.sockets[0];
  subscribe(s, 9);
  channel.stop();
  assert.deepStrictEqual(s.sent[1], { jsonrpc: '2.0', method: 'get_sip_call_status', params: { req_type: 'stop', subscription_id: 9 }, id: 2 });
  assert.ok(s.closed);
  s.drop(1000, ''); // the close event of our own close() must be ignored
  assert.strictEqual(calls.pollingStart, 0);
  assert.strictEqual(channel.phase, 'idle');
});

test('start() again (device change): previous session is stopped, late events from it are ignored', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  const first = calls.sockets[0];
  subscribe(first);
  channel.start('wss://192.168.44.33/ws/datastream', AUTH);
  assert.ok(first.closed);
  push(first, 'Ringing');
  first.drop();
  assert.deepStrictEqual(calls.statuses, []);
  assert.strictEqual(calls.pollingStart, 0);
  assert.strictEqual(calls.sockets[1].url, 'wss://192.168.44.33/ws/datastream');
  assert.strictEqual(channel.phase, 'connecting');
});

test('non-JSON / unrelated frames are ignored', () => {
  const { channel, calls } = setup();
  channel.start(URL, AUTH);
  const s = calls.sockets[0];
  subscribe(s);
  s.onmessage({ data: 'not json' });
  s.receive({ jsonrpc: '2.0', method: 'get_iobox_status', params: { data: { CallState: 'Call', TestCallState: 'Idle' } } });
  s.receive({ jsonrpc: '2.0', method: 'get_sip_call_status', params: { data: { CallState: 1 } } });
  assert.deepStrictEqual(calls.statuses, []);
  assert.strictEqual(channel.phase, 'subscribed');
});
