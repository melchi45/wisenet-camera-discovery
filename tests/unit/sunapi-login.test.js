'use strict';

// SRS FR-4.13 (src/shared-v2/modules/sunapiLogin.ts), with a stand-in for the
// native host's port.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'sunapiLogin.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'node', target: 'es2020',
});

/** `answer`: what the host sends for a request; undefined for no host at all. */
function setup(answer, { extension = true } = {}) {
  const calls = { host: 0, browser: 0, closed: 0 };
  const chrome = { runtime: { connectNative() {
    if (answer === undefined) throw new Error('Specified native messaging host not found.');
    let receive;
    return {
      onMessage: { addListener: (listener) => { receive = listener; } },
      onDisconnect: { addListener() {} },
      postMessage(message) {
        calls.host += 1;
        if (answer !== 'silent') setImmediate(() => receive({ requestId: message.requestId, ...answer }));
      },
      disconnect() { calls.closed += 1; },
    };
  } } };
  class SunapiError extends Error {
    constructor({ errorCode, message }) { super(message); this.errorCode = errorCode; }
  }
  const mod = { exports: {} };
  const quiet = { ...console, debug() {} };
  new Function('module', 'exports', 'require', 'chrome', 'socket', 'IS_EXTENSION', 'SunapiError', 'console', outputFiles[0].text)(
    mod, mod.exports, require, chrome, { HOST_NAME: 'host' }, extension, SunapiError, quiet,
  );
  const manager = { attach() {}, init: async () => { calls.browser += 1; return 'browser'; } };
  let kept = null;
  const slot = { get: () => kept, set: (client) => { kept = client; } };
  const login = (protocol, viaHost = false) => mod.exports.loginToDevice(manager, { cameraIp: '10.0.0.1', protocol }, viaHost, slot);
  return { calls, slot, login };
}

const OK = { type: 'httpResponse', status: 200, body: '{"MaxChannel":4}' };
const DOWN = { type: 'httpError', message: 'timeout' };

test('an HTTP device logs in through the native host in the extension', async () => {
  const { calls, slot, login } = setup(OK);
  assert.deepStrictEqual(await login('http'), { MaxChannel: 4 });
  assert.deepStrictEqual(calls, { host: 1, browser: 0, closed: 0 });
  assert.notStrictEqual(slot.get(), null);
});

test('without an answer through the host, HTTP goes on in the browser', async () => {
  for (const answer of [undefined, DOWN]) {
    const { calls, slot, login } = setup(answer);
    assert.strictEqual(await login('http'), 'browser');
    assert.strictEqual(calls.browser, 1);
    assert.strictEqual(slot.get(), null);
  }
});

test('a refused login is not tried again in the browser', async () => {
  for (const status of [401, 490]) {
    const { calls, login } = setup({ type: 'httpResponse', status, body: '' });
    await assert.rejects(login('http'), { errorCode: status });
    assert.deepStrictEqual([calls.host, calls.browser], [1, 0]);
  }
});

test('a silent HTTP device fails after 5 s, as in the browser', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, login } = setup('silent');
  const failed = assert.rejects(login('http'), { errorCode: 408 });
  t.mock.timers.tick(5000);
  await failed;
  assert.strictEqual(calls.browser, 0);
});

test('a connection that was ended meanwhile does not go on in the browser', async () => {
  const { calls, slot, login } = setup(DOWN);
  const result = login('http');
  slot.set(null);
  await assert.rejects(result, { errorCode: -1 });
  assert.strictEqual(calls.browser, 0);
});

test('HTTPS uses the host only when asked, and then nothing else', async () => {
  const trusted = setup(OK);
  assert.strictEqual(await trusted.login('https'), 'browser');
  assert.strictEqual(trusted.calls.host, 0);
  const untrusted = setup(DOWN);
  await assert.rejects(untrusted.login('https', true), { errorCode: -1 });
  assert.strictEqual(untrusted.calls.browser, 0);
});

test('a web page has no native host', async () => {
  const { calls, login } = setup(OK, { extension: false });
  assert.strictEqual(await login('http'), 'browser');
  assert.strictEqual(calls.host, 0);
});
