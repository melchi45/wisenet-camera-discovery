'use strict';

// docs/time-lapse/TC.md TL-1 to TL-5 (native-host/timeLapse.ts, modules/timeLapse/pictures.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const HOST = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host');
const { TimeLapse, isInHours, lapseFile, listLapses, nextAt } = require(path.join(HOST, 'timeLapse.js'));
const load = (file) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', file)], bundle: true, write: false, format: 'cjs', platform: 'node' });
  const module = { exports: {} };
  new Function('module', 'exports', outputFiles[0].text)(module, module.exports);
  return module.exports;
};
const { picked, picturesPerDay, timeOf } = load('shared-v2/modules/timeLapse/pictures.ts');
const { newInit, decoderConfigOf, timescaleOf } = load('shared-v2/modules/recording/videoCodec.ts');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAC = '00:09:18:01:02:03';
const CAMERA = { mac: MAC, url: 'http://10.0.0.1:80', account: 'text', channel: 1 };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const DIGEST = { 'www-authenticate': 'Digest realm="r", nonce="n"' };

function start(t, answer, camera = CAMERA, settings = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-lapse-'));
  const told = [];
  const asked = [];
  const lapse = new TimeLapse({
    get: async (url, headers) => { asked.push(url); return { headers: {}, body: JPEG, status: 200, ...(await answer(headers)) }; },
    decrypt: () => ({ username: 'u', password: 'p' }),
    authorize: (uri, account, challenge, count) => `${challenge.nonce}/${count}`,
    parseChallenge: () => ({ nonce: 'n' }),
    tell: (message) => told.push(message),
  }, 1, 50);
  t.after(() => { lapse.stop(); fs.rmSync(folder, { recursive: true, force: true }); });
  lapse.set([camera], { folder, seconds: 1, from: '00:00', to: '00:00', ...settings });
  return { lapse, folder, told, asked, states: () => told.map(({ state }) => state) };
}
const files = (folder) => fs.readdirSync(folder, { recursive: true }).filter((name) => /\.(jpg|part)$/.test(name)).map((name) => name.split(path.sep).join('/'));

test('TL-1: the times of the pictures', () => {
  const at = (text) => new Date(`2027-01-02T${text}`);
  assert.deepStrictEqual(['07:59:59', '08:00:00', '17:59:59', '18:00:00'].map((time) => isInHours({ from: '08:00', to: '18:00' }, at(time))), [false, true, true, false]);
  assert.deepStrictEqual(['21:59:00', '22:00:00', '03:00:00', '06:00:00'].map((time) => isInHours({ from: '22:00', to: '06:00' }, at(time))), [false, true, true, false]);
  assert.ok(isInHours({ from: '00:00', to: '00:00' }, at('12:00:00')));
  assert.strictEqual(nextAt(at('12:07:31').getTime(), 600), at('12:10:00').getTime());
  assert.strictEqual(nextAt(at('12:10:00').getTime(), 600), at('12:20:00').getTime());
  assert.strictEqual(nextAt(at('23:59:59').getTime(), 3600), new Date('2027-01-03T00:00').getTime());
});

test('TL-2: pictures go to a file each, by camera, channel and day, and the page can read them', async (t) => {
  const { lapse, folder, asked, states } = start(t, (headers) => (headers.Authorization ? {} : { status: 401, headers: DIGEST }), { ...CAMERA, channel: 3 });
  await wait(2300);
  const made = files(folder);
  assert.ok(made.length >= 2 && made.length <= 4, String(made));
  assert.ok(made.every((name) => /^timelapse_000918010203_ch3\/\d{4}-\d\d-\d\d\/\d{6}\.jpg$/.test(name)), String(made));
  assert.ok(asked.every((url) => url.endsWith('video.cgi?msubmenu=snapshot&action=view&Channel=2')));
  assert.ok(states().every((state) => state === 'taking'));
  // The same again changes nothing; a picture would come at once after a new start.
  const count = asked.length;
  lapse.set([{ ...CAMERA, channel: 3 }], { folder, seconds: 1, from: '00:00', to: '00:00' });
  assert.strictEqual(asked.length, count);
  lapse.stop();

  fs.writeFileSync(path.join(folder, 'timelapse_000918010203_ch3', 'notes.txt'), 'x');
  fs.mkdirSync(path.join(folder, 'timelapse_x'));
  const [found, ...others] = await listLapses(folder);
  assert.strictEqual(others.length, 0);
  assert.deepStrictEqual([found.mac, found.channel], [MAC, 3]);
  const [{ day }] = found.days;
  assert.strictEqual(found.days.reduce((sum, one) => sum + one.count, 0), files(folder).length);
  const [name] = await lapseFile(found.id, day);
  assert.strictEqual(fs.readFileSync((await lapseFile(found.id, day, name)).file).toString('base64'), JPEG);
  for (const wrong of [[found.id, '..'], [found.id, day, '../../notes.txt'], [found.id, day, 'a.jpg'], ['lapse99', day], ['toString', day]]) assert.strictEqual(await lapseFile(...wrong), null, String(wrong));
});

test('TL-3: a refused account is not tried again, and what is no picture is not kept', async (t) => {
  const refused = start(t, () => ({ status: 401, headers: DIGEST }));
  const text = start(t, () => ({ body: Buffer.from('NG Error 600').toString('base64') }));
  const isOut = new Date().getHours() === 3 ? ['04:00', '05:00'] : ['03:00', '04:00'];
  const waiting = start(t, () => ({}), CAMERA, { from: isOut[0], to: isOut[1] });
  await wait(1500);
  assert.deepStrictEqual([refused.states(), refused.asked.length], [['refused'], 2]);
  assert.deepStrictEqual(text.states(), ['unsupported']);
  assert.deepStrictEqual([waiting.states(), waiting.asked.length], [['waiting'], 0]);
  assert.deepStrictEqual([refused, text, waiting].flatMap(({ folder }) => files(folder)), []);
});

test('TL-4: an outage, a file that is there, and a folder that cannot be used', async (t) => {
  let isDown = true;
  const { told, states } = start(t, () => { if (isDown) throw new Error('down'); return {}; }, CAMERA, { seconds: 3600 });
  await wait(30);
  isDown = false;
  await wait(200); // not an hour
  assert.deepStrictEqual(states(), ['noAnswer', 'taking']);
  assert.ok(Math.abs(told[1].at - Date.now()) < 5000);

  const relative = start(t, () => ({}), CAMERA, { folder: 'here' });
  assert.deepStrictEqual([relative.told[0].state, relative.asked.length], ['failed', 0]);
  const file = path.join(os.tmpdir(), `wisenet-lapse-${process.pid}.txt`);
  fs.writeFileSync(file, '');
  t.after(() => fs.rmSync(file));
  const blocked = start(t, () => ({}), CAMERA, { folder: file });
  await wait(50);
  assert.strictEqual(blocked.told[0].state, 'failed');
  assert.ok(blocked.told[0].reason.length > 0);
});

test('TL-5: which pictures go into the video', () => {
  const list = (day, ...names) => names.map((name) => ({ day, name: `${name}.jpg` }));
  const pictures = [...list('2027-01-01', '080000', '115900', '121000', '170000'), ...list('2027-01-02', '080000')];
  const names = (seconds) => picked(pictures, seconds).map(({ day, name }) => `${day.slice(-2)} ${name.slice(0, 6)}`);
  assert.strictEqual(picked(pictures, 0).length, 5);
  assert.deepStrictEqual(names(86400), ['01 115900', '02 080000']); // of each day the one of noon
  assert.deepStrictEqual(names(3600), ['01 080000', '01 115900', '01 121000', '01 170000', '02 080000']);
  assert.deepStrictEqual(timeOf(pictures[1]), new Date(2027, 0, 1, 11, 59));
  assert.deepStrictEqual([picturesPerDay(600, '00:00', '00:00'), picturesPerDay(600, '08:00', '18:00'), picturesPerDay(60, '22:00', '06:00')], [144, 60, 480]);
  const config = { codec: 'vp09.00.51.08', codedWidth: 1280, codedHeight: 720 };
  assert.deepStrictEqual([decoderConfigOf(newInit(config, 90000)), timescaleOf(newInit(config, 90000))], [config, 90000]);
});
