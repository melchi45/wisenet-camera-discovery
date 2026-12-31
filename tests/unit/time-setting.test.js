'use strict';

// SRS FR-2.24, TC-142 (src/shared-v2/modules/settingsChange.ts, timeSetting.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const modules = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules');
const { outputFiles } = esbuild.buildSync({
  stdin: { contents: "export * from './settingsChange'; export * from './timeSetting';", resolveDir: modules, loader: 'ts' },
  bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
const { changeSetting, changeSettings, ntpSetting, parseServers, pcTimeSetting } = mod.exports;

const target = (n) => ({ name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: `M${n}`, port: '80', protocol: 'http' });
const date = (fields) => JSON.stringify({ LocalTime: '2027-01-01 09:00:00', UTCTime: '2027-01-01 00:00:00', SyncType: 'Manual', ...fields });

/** Answers in turn; an Error is thrown. */
function device(...answers) {
  const uris = [];
  const request = async (_target, uri) => {
    uris.push(uri);
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return typeof answer === 'number' ? { status: answer, body: '' } : { status: 200, body: answer };
  };
  return { uris, request };
}

test('TC-142: names and addresses of servers', () => {
  assert.deepStrictEqual(parseServers(' 192.168.0.10 , pool.ntp.org,fe80::1, '), ['192.168.0.10', 'pool.ntp.org', 'fe80::1']);
  for (const typed of ['', ' , ', 'a b', 'a&SyncType=Manual', 'a#b', 'http://a', '-a.org', 'a..b', 'a%2Cb', 'a,b,c,d,e,f', 'x'.repeat(254)]) {
    assert.strictEqual(parseServers(typed), null, typed);
  }
});

test('TC-142: the NTP servers', () => {
  const change = ntpSetting(['10.0.0.9', 'pool.ntp.org']);
  assert.strictEqual(change.uriFor(date({})), '/stw-cgi/system.cgi?msubmenu=date&action=set&SyncType=NTP&NTPURLList=10.0.0.9,pool.ntp.org');
  for (const list of [['10.0.0.9', 'pool.ntp.org'], '10.0.0.9,pool.ntp.org']) {
    assert.strictEqual(change.uriFor(date({ SyncType: 'NTP', NTPURLList: list })), null);
  }
  assert.strictEqual(change.uriFor('SyncType=NTP\r\nNTPURLList=10.0.0.9,pool.ntp.org\r\n'), null);
  assert.strictEqual(change.isDone(date({ SyncType: 'NTP', NTPURLList: 'pool.ntp.org' })), false);
  assert.strictEqual(change.isDone(date({ NTPURLList: '10.0.0.9,pool.ntp.org' })), false);
});

test("TC-142: this PC's time, in the zone of the device", () => {
  const change = pcTimeSetting(() => Date.UTC(2027, 11, 31, 20, 5, 6, 400));
  const set = (fields) => change.uriFor(date(fields)).split('&').slice(2).join('&');
  assert.strictEqual(set({}), 'SyncType=Manual&Year=2028&Month=1&Day=1&Hour=5&Minute=5&Second=6');
  // The clock is wrong by years, the zone (UTC-3:30) is still known.
  assert.strictEqual(set({ LocalTime: '1999-12-31 20:30:00', UTCTime: '2000-01-01 00:00:00' }), 'SyncType=Manual&Year=2027&Month=12&Day=31&Hour=16&Minute=35&Second=6');
  assert.strictEqual(change.isDone(date({ UTCTime: '2027-12-31 20:05:09' })), true);
  assert.strictEqual(change.isDone(date({ UTCTime: '2027-12-31 21:05:06' })), false);
  assert.strictEqual(change.isDone(date({ UTCTime: '2027-12-31 20:05:06', SyncType: 'NTP' })), false);
  assert.throws(() => change.uriFor(date({ LocalTime: undefined })));
});

test('TC-142: the change is sent once, and the device is asked what it has now', async () => {
  const change = ntpSetting(['a']);
  const done = date({ SyncType: 'NTP', NTPURLList: 'a' });
  const outcome = async (...answers) => {
    const { uris, request } = device(...answers);
    const { state, code } = await changeSetting(target(1), change, request, 0);
    return [code === undefined ? state : `${state} ${code}`, uris.filter((uri) => uri.includes('action=set')).length, uris.length];
  };
  assert.deepStrictEqual(await outcome(date({}), '', done), ['changed', 1, 3]);
  assert.deepStrictEqual(await outcome(date({}), '', date({}), done), ['changed', 1, 4]); // it needs a moment
  assert.deepStrictEqual(await outcome(date({}), '', date({}), date({}), date({})), ['notConfirmed', 1, 5]);
  assert.deepStrictEqual(await outcome(done), ['same', 0, 1]);
  assert.deepStrictEqual(await outcome(401), ['failed 401', 0, 1]);
  assert.deepStrictEqual(await outcome(new Error('no')), ['unreachable', 0, 1]);
  assert.deepStrictEqual(await outcome(date({}), 400), ['failed 400', 1, 2]);
  assert.deepStrictEqual(await outcome(date({}), new Error('no')), ['unknown', 1, 2]);
  assert.deepStrictEqual(await outcome(date({}), '', new Error('no')), ['unknown', 1, 3]);
  const { uris, request } = device(date({ UTCTime: '' }));
  assert.deepStrictEqual(await changeSetting(target(1), pcTimeSetting(), request, 0), { state: 'notPossible' });
  assert.strictEqual(uris.length, 1);
});

test('TC-142: one device after the other, and none after Stop', async () => {
  const controller = new AbortController();
  const log = [];
  const change = ntpSetting(['a']);
  await changeSettings([1, 2, 3].map((n) => ({ target: target(n), change })), async ({ target: { ip } }, uri) => {
    log.push(`${ip} ${uri.includes('action=set') ? 'set' : 'view'}`);
    if (ip === '10.0.0.2') controller.abort(); // the device in progress is finished
    return { status: 200, body: log.includes(`${ip} set`) ? date({ SyncType: 'NTP', NTPURLList: 'a' }) : date({}) };
  }, controller.signal, ({ target: { ip } }, { state }) => log.push(`${ip} ${state}`), 0);
  const all = (ip) => ['running', 'view', 'set', 'view', 'changed'].map((step) => `${ip} ${step}`);
  assert.deepStrictEqual(log, [...all('10.0.0.1'), ...all('10.0.0.2'), '10.0.0.3 stopped']);
});
