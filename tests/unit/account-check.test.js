'use strict';

// docs/saved-accounts/ FR-7: the rules of the check at the start
// (src/shared-v2/modules/accountCheck.ts), and locked devices (FR-5).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

function load(name) {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', name)], bundle: true, write: false, format: 'cjs', target: 'es2020', platform: 'neutral',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'IS_EXTENSION', outputFiles[0].text)(mod, mod.exports, false);
  return mod.exports;
}
const { checkSavedAccounts, BULK_REFUSALS } = load('accountCheck.ts');
const { SavedAccounts } = load('savedAccounts.ts');

const OK = { status: 200, body: '{"Model":"XNV"}' };

/** `answers`: per device, one for each request; an Error means no answer. */
async function check(answers, { accounts = () => ({ username: 'u', password: 'p' }), abortAt } = {}) {
  const targets = answers.map((_one, i) => ({ name: `CAM-${i}`, ip: `10.0.0.${i}`, mac: `M${i}`, port: '80', protocol: 'http' }));
  const asked = answers.map(() => 0);
  const refused = [];
  const progress = [];
  const controller = new AbortController();
  const { states, bulk } = await checkSavedAccounts({
    targets, retryMs: 1, signal: controller.signal,
    account: async (mac) => accounts(mac, asked[Number(mac.slice(1))]),
    request: async (target, uri) => {
      assert.match(uri, /deviceinfo/); // nothing but the login
      const i = targets.indexOf(target);
      const answer = [answers[i]].flat()[asked[i]];
      asked[i] += 1;
      if (i === abortAt) controller.abort();
      await new Promise((resolve) => setImmediate(resolve));
      if (answer instanceof Error) throw answer;
      return typeof answer === 'number' ? { status: answer, body: '' } : answer;
    },
    onRefused: (target, status) => refused.push([target.mac, status]),
    onProgress: (done) => progress.push(done),
  });
  return { states: [...states.values()], bulk, asked, refused, progress };
}

test('one login per device; only silence is asked once more', async () => {
  const silent = new Error('timeout');
  const result = await check([OK, 401, 490, [silent, OK], [silent, silent], 500]);
  assert.deepStrictEqual(result.states, ['ok', 'login', 'locked', 'ok', 'unreachable', 'failed']);
  assert.deepStrictEqual(result.asked, [1, 1, 1, 2, 2, 1]);
  assert.deepStrictEqual(result.refused.sort(), [['M1', 401], ['M2', 490]]);
  assert.strictEqual(result.bulk, false);
  assert.strictEqual(result.progress.at(-1), 6);
});

test('several refusals in a row end it; each is noted, also of those still waiting for an answer', async () => {
  const result = await check(Array(20).fill(401));
  assert.strictEqual(result.bulk, true);
  const asked = result.asked.filter((count) => count > 0).length;
  assert.ok(asked >= BULK_REFUSALS && asked < BULK_REFUSALS + 4, `${asked} asked`);
  assert.strictEqual(result.refused.length, asked);
  assert.strictEqual(result.states.filter((state) => state === 'login').length, asked);
  assert.strictEqual(result.states.filter((state) => state === 'notAsked').length, 20 - asked);
});

test('a login that works in between starts the count again', async () => {
  const result = await check([401, 401, 401, 401, OK, 401, 401, 401, 401, OK]);
  assert.strictEqual(result.bulk, false);
  assert.deepStrictEqual(result.asked, Array(10).fill(1));
});

test('without a readable account a device is not asked; a new one is used for the second try', async () => {
  const none = await check([OK, OK], { accounts: () => null });
  assert.deepStrictEqual(none.states, ['unreadable', 'unreadable']);
  assert.deepStrictEqual(none.asked, [0, 0]);
  const seen = [];
  await check([[new Error(''), OK]], { accounts: (_mac, asked) => { seen.push(asked); return { username: 'u', password: String(asked) }; } });
  assert.deepStrictEqual(seen, [0, 1]);
});

test('ended by the user: nobody else is asked, and there is no second try', async () => {
  const result = await check([...Array(4).fill(new Error('timeout')), ...Array(6).fill(OK)], { abortAt: 0 });
  assert.deepStrictEqual(result.asked.slice(4), Array(6).fill(0));
  assert.ok(result.asked.every((count) => count <= 1));
});

test('a locked device keeps its account, for the next browser session', async () => {
  const area = () => {
    const stored = {};
    return { stored, get: async (key) => ({ [key]: stored[key] }), set: async (items) => { Object.assign(stored, JSON.parse(JSON.stringify(items))); } };
  };
  const cipher = { encryptAccount: async (_mac, account) => JSON.stringify(account), decryptAccount: async (_mac, data) => JSON.parse(data) };
  const [local, session] = [area(), area()];
  const mac = '00:09:18:AA:BB:CC';
  const accounts = new SavedAccounts(local, cipher, undefined, session);
  await accounts.save(mac, { username: 'u', password: 'p' });
  for (const code of [490, 0x020b]) {
    await accounts.loginFailed(mac, code);
    assert.deepStrictEqual([accounts.has(mac), accounts.isLocked(mac), accounts.isRefused(mac), accounts.usableCount], [false, true, false, 0]);
    assert.strictEqual(await accounts.get(mac), null);
  }
  const reloaded = new SavedAccounts(local, cipher, undefined, session);
  await reloaded.load();
  assert.strictEqual(reloaded.isLocked(mac), true);
  const restarted = new SavedAccounts(local, cipher, undefined, area());
  await restarted.load();
  assert.strictEqual((await restarted.get(mac)).password, 'p');
  await reloaded.save(mac, { username: 'u', password: 'new' }); // the login worked
  assert.strictEqual(reloaded.has(mac), true);
  await accounts.loginFailed(mac, 401);
  assert.deepStrictEqual([accounts.isRefused(mac), accounts.has(mac)], [true, false]);
});
