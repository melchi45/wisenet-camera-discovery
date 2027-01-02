'use strict';

// ROADMAP F33: src/nodejs/deviceChanges.ts and webhook.ts, as built.

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const DIST = path.join(__dirname, '..', '..', 'dist', 'nodejs');
const { DeviceChanges } = require(path.join(DIST, 'deviceChanges.js'));
const { Webhook } = require(path.join(DIST, 'webhook.js'));

const device = (n, chIP = `192.168.1.${n}`) => ({
  chDeviceName: `CAM-${n}`, chIP, chMac: `00:09:18:00:00:0${n}`, chPassword: 'secret-pw', url: `http://${chIP}:80`, nHttpPort: 80,
});

function setup() {
  const changes = [];
  const watch = new DeviceChanges((change) => changes.push(change), () => new Date(0));
  const round = (...devices) => { devices.forEach((d) => watch.seen(d)); watch.roundFinished(); };
  /** What the last rounds reported, as `type name`. */
  const told = () => changes.splice(0).map((change) => `${change.type.replace('device.', '')} ${change.device.name}`);
  return { watch, round, told, changes };
}

test('the first three rounds only learn what is there', () => {
  const { round, told } = setup();
  round(device(1));
  round(device(1), device(2)); // its first answer was lost
  round(device(1));
  assert.deepStrictEqual(told(), []);
  round(device(1), device(2), device(3));
  assert.deepStrictEqual(told(), ['added CAM-3']);
});

test('gone after three silent rounds, and added when it comes back', () => {
  const { round, told } = setup();
  for (let i = 0; i < 3; i++) round(device(1), device(2));
  round(device(1));
  round(device(1));
  assert.deepStrictEqual(told(), []);
  round(device(1), device(2)); // answered in time: counted from the start again
  round(device(1));
  round(device(1));
  assert.deepStrictEqual(told(), []);
  round(device(1));
  assert.deepStrictEqual(told(), ['gone CAM-2']);
  round(device(1));
  assert.deepStrictEqual(told(), []);
  round(device(1), device(2));
  assert.deepStrictEqual(told(), ['added CAM-2']);
});

test('another address is one change, and the message has no password', () => {
  const { round, changes } = setup();
  for (let i = 0; i < 3; i++) round(device(1));
  round(device(1, '192.168.1.99'));
  assert.strictEqual(changes.length, 1);
  assert.strictEqual(changes[0].type, 'device.addressChanged');
  assert.strictEqual(changes[0].previousIp, '192.168.1.1');
  assert.strictEqual(changes[0].device.ip, '192.168.1.99');
  assert.strictEqual(changes[0].time, '1970-01-01T00:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(changes), /secret-pw/);
});

test('devices without a MAC are told apart by address', () => {
  const { round, told } = setup();
  for (let i = 0; i < 3; i++) round({ ...device(1), chMac: '' });
  round({ ...device(1), chMac: '' }, { ...device(2), chMac: '00:00:00:00:00:00' });
  assert.deepStrictEqual(told(), ['added CAM-2']);
});

/** A receiver that gives `answers` in turn, then 200. */
async function receiver(t, answers, headers = {}) {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      got.push({ url: req.url, type: req.headers['content-type'], body: JSON.parse(body) });
      const answer = answers.shift() ?? 200;
      if (answer === 'drop') req.socket.destroy();
      else if (answer !== 'silent') res.writeHead(answer, headers).end('x');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const until = async (count) => {
    for (let i = 0; i < 200 && got.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    await new Promise((resolve) => setTimeout(resolve, 60)); // nothing more may come
    assert.strictEqual(got.length, count);
    return got.map((message) => message.body.n);
  };
  return { url: `http://127.0.0.1:${server.address().port}/hook/secret-token`, got, until };
}

test('delivers in order and tries again when the receiver is down', async (t) => {
  const { url, got, until } = await receiver(t, [503, 'drop', 'silent', 200, 200]);
  const webhook = new Webhook(url, { retryDelaysMs: [5, 5, 5], timeoutMs: 100, log: () => {} });
  webhook.send({ n: 1 });
  webhook.send({ n: 2 });
  assert.deepStrictEqual(await until(5), [1, 1, 1, 1, 2]);
  assert.strictEqual(got[0].url, '/hook/secret-token');
  assert.strictEqual(got[0].type, 'application/json');
});

test('gives up on a refusal or after the last try, without its address in the log', async (t) => {
  const log = [];
  const { url, until } = await receiver(t, [404, 500, 500, 302, 200], { Location: '/elsewhere' });
  const webhook = new Webhook(url, { retryDelaysMs: [5], log: (line) => log.push(line) });
  for (let n = 1; n <= 4; n++) webhook.send({ n });
  assert.deepStrictEqual(await until(5), [1, 2, 2, 3, 4]);
  assert.deepStrictEqual(log.map((line) => /answered (\d+)/.exec(line)?.[1]), ['404', '500', '302']);
  assert.doesNotMatch(log.join(), /secret-token/);
});

test('refuses an address it cannot use, without repeating it', () => {
  for (const url of ['nonsense-secret', 'ftp://host-secret/', 'http://user:secret@host/']) {
    assert.throws(() => new Webhook(url), (error) => !/secret/.test(error.message), url);
  }
});

test('tells what became of each message, and nothing is sent after stopping', async (t) => {
  const codes = [];
  const { url, until } = await receiver(t, [200, 404, 500, 500]);
  const webhook = new Webhook(url, { retryDelaysMs: [5], log: () => {}, onResult: (code) => codes.push(code) });
  for (let n = 1; n <= 3; n++) webhook.send({ n });
  assert.deepStrictEqual(await until(4), [1, 2, 3, 3]);
  assert.deepStrictEqual(codes, ['', 'HTTP 404', 'HTTP 500']);

  const other = await receiver(t, [500]);
  const stopped = new Webhook(other.url, { retryDelaysMs: [20], log: () => {}, onResult: (code) => codes.push(code) });
  stopped.send({ n: 1 });
  stopped.send({ n: 2 });
  for (let i = 0; i < 100 && other.got.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 2));
  stopped.stop();
  stopped.send({ n: 3 });
  assert.deepStrictEqual(await other.until(1), [1]);
  assert.strictEqual(codes.length, 3);
});
