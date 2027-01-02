'use strict';

// docs/onvif-live/TC.md OL-1 to OL-5 (native-host/onvifMedia.ts, native-host/rtspRelay.ts).

const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');

const HOST = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host');
const { readProfiles } = require(path.join(HOST, 'onvifMedia.js'));
const { readDescription, RtspRelay } = require(path.join(HOST, 'rtspRelay.js'));
const { FakeOnvifCamera, md5 } = require('../extension/fake-onvif-camera');

const tools = {
  post: async (url, headers, body) => {
    const answer = await fetch(url, { method: 'POST', headers: { 'Content-Type': headers['Content-Type'], ...(headers.Authorization ? { Authorization: headers.Authorization } : {}) }, body });
    return { status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() };
  },
  parseChallenge: (header) => Object.fromEntries([...header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)].map(([, name, quoted, plain]) => [name, quoted ?? plain])),
  authorize: (method, uri, username, password, { realm, nonce }) => `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${md5(`${md5(`${username}:${realm}:${password}`)}:${nonce}:${md5(`${method}:${uri}`)}`)}"`,
};
async function fake(t, options) {
  const camera = await new FakeOnvifCamera(options).start();
  t.after(() => camera.stop());
  return camera;
}

test('OL-1: profiles with their addresses, always on the camera that was asked', async (t) => {
  const camera = await fake(t, { clock: 3 * 3600_000 }); // its clock is wrong, and it names another host
  const profiles = await readProfiles(camera.service, camera.username, camera.password, tools);
  const port = camera.server.address().port;
  assert.deepStrictEqual(profiles, [
    { name: 'Main <b>', encoding: 'VP9', width: 320, height: 180, fps: 10, source: 'lens1', url: `rtsp://127.0.0.1:${port}/live?channel=1&subtype=0` },
    { name: 'Missing', encoding: 'H264', width: 640, height: 360, fps: 10, source: 'lens1', url: `rtsp://127.0.0.1:${port}/none` },
  ]);
  const newer = await fake(t, { media2: true });
  assert.deepStrictEqual((await readProfiles(newer.service, newer.username, newer.password, tools)).map(({ name, encoding }) => [name, encoding]), [['Main <b>', 'H265'], ['Missing', 'H264']]);
  assert.ok(newer.asked.every((asked) => !asked.startsWith('/onvif/media ')));
});

test('OL-2: a wrong account is tried once, and what is no camera is told', async (t) => {
  const camera = await fake(t);
  await assert.rejects(readProfiles(camera.service, camera.username, 'wrong', tools), { problem: 'refused' });
  assert.strictEqual(camera.logins, 1);
  await assert.rejects(readProfiles('http://127.0.0.1:1/', 'a', 'b', tools), { problem: 'noAnswer' });
  await assert.rejects(readProfiles(camera.service, 'a', 'b', { ...tools, post: async () => ({ status: 404, headers: {}, body: '<html>' }) }), { problem: 'unsupported' });
  // HTTP Digest instead of the token, and refused: two requests with the account, no more.
  let asked = 0;
  await assert.rejects(readProfiles(camera.service, 'a', 'b', { ...tools, post: async (url, headers, body) => {
    if (body.includes('GetSystemDateAndTime')) return { status: 200, headers: {}, body: '' };
    asked++;
    return { status: 401, headers: { 'www-authenticate': 'Digest realm="r", nonce="n"' }, body: '' };
  } }), { problem: 'refused' });
  assert.strictEqual(asked, 2);
});

test('OL-3: a description in the form that the player knows', () => {
  const lines = (...all) => ['v=0', 's=x', 'a=control:*', ...all, ''].join('\r\n');
  const told = readDescription(lines('m=audio 0 RTP/AVP 97 8', 'a=rtpmap:97 L16/8000', 'a=control:trackID=9', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 h265/90000', 'a=fmtp:96 sprop-vps=AA==;sprop-sps=BB==', 'a=control:rtsp://10.0.0.1/s/v', 'm=video 0 RTP/AVP 26'), 'rtsp://10.0.0.1/s?x=1');
  assert.deepStrictEqual([told.tracks, told.session], [['rtsp://10.0.0.1/s/v', 'rtsp://10.0.0.1/s?x=1/trackID=9'], 'rtsp://10.0.0.1/s?x=1']);
  const text = told.sdp.split('\r\n');
  assert.deepStrictEqual(text.slice(6), ['m=video 0 RTP/AVP 96', 'a=rtpmap:96 H265/90000', 'a=fmtp:96 sprop-vps=AA==; sprop-sps=BB==', 'a=control:trackID=0', 'm=audio 0 RTP/AVP 8', 'a=rtpmap:8 PCMA/8000', 'a=control:trackID=1', '']);
  assert.match(readDescription(lines('m=video 0 RTP/AVP 26'), 'rtsp://a/').sdp, /a=rtpmap:26 JPEG\/90000/);
  assert.strictEqual(readDescription(lines('m=video 0 RTP/AVP 96', 'a=rtpmap:96 MP4V-ES/90000'), 'rtsp://a/'), null);
  assert.ok(!readDescription(lines('m=video 0 RTP/AVP 26', 'm=audio 0 RTP/AVP 0', 'a=sendonly'), 'rtsp://a/').sdp.includes('audio'));
});

/** As the player asks. Resolves at the end, or with enough video. */
function watch(url, username, password, { bytes = 20000 } = {}) {
  return new Promise((resolve) => {
    const base = 'rtsp://127.0.0.1/0/live/media.smp';
    const asks = [`OPTIONS ${base}`, `DESCRIBE ${base}`, `SETUP ${base}/trackID=0`, `PLAY ${base}`, `GET_PARAMETER ${base}`];
    const answers = [];
    let [step, video] = [0, 0];
    const next = () => { if (step < asks.length) relay.send(Buffer.from(`${asks[step]} RTSP/1.0\r\nCSeq: ${++step * 7}\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n\r\n`)); };
    const relay = new RtspRelay({ url, username, password }, tools, {
      onOpen: next,
      onData(data) {
        if (data[0] === 0x24) {
          for (let at = 0; at < data.length; at += 4 + data.readUInt16BE(at + 2)) assert.strictEqual(data[at], 0x24);
          video += data.length;
          if (video > bytes) relay.close();
          return;
        }
        answers.push(data.toString());
        next();
      },
      onEnd: (problem, detail) => resolve({ problem, detail, answers, video }),
    });
  });
}

test('OL-4: the relay signs in, maps the tracks and passes the video on', async (t) => {
  const camera = await fake(t);
  const url = `rtsp://127.0.0.1:${camera.server.address().port}/live?channel=1&subtype=0`;
  const { problem, answers, video } = await watch(url, camera.username, camera.password);
  assert.deepStrictEqual([problem, video > 20000], [null, true]);
  assert.deepStrictEqual(answers.map((text) => /^RTSP\/1\.0 200 OK\r\nCSeq: (\d+)\r\n/.exec(text)?.[1]), ['7', '14', '21', '28', '35']);
  assert.match(answers[1], /Content-Type: application\/sdp\r\nContent-Base: rtsp:\/\/127\.0\.0\.1\/0\/live\/media\.smp\/\r\n/);
  assert.match(answers[2], /\r\nSession: 77;timeout=60\r\nTransport: RTP\/AVP\/TCP;unicast;interleaved=0-1/);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepStrictEqual(camera.rtsp.map((text) => text.replace(url, '')), ['OPTIONS ', 'DESCRIBE ', 'DESCRIBE ', 'SETUP /trackID=3', 'PLAY /', 'OPTIONS /', 'TEARDOWN /']); // it has no GET_PARAMETER
  assert.strictEqual(camera.sockets.size, 0);
});

test('OL-5: why there is no video', async (t) => {
  const camera = await fake(t);
  const at = (place) => `rtsp://127.0.0.1:${camera.server.address().port}/${place}`;
  assert.strictEqual((await watch(at('live?channel=1&subtype=0'), camera.username, 'wrong')).problem, 'refused');
  assert.strictEqual(camera.logins, 1);
  assert.strictEqual((await watch(at('none'), camera.username, camera.password)).problem, 'notFound');
  assert.strictEqual((await watch('rtsp://127.0.0.1:1/', 'a', 'b')).problem, 'noAnswer');

  const say = async (text) => {
    const server = net.createServer((socket) => { socket.on('error', () => {}); socket.on('data', (data) => socket.write(text(data.toString()))); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const result = await watch(`rtsp://127.0.0.1:${server.address().port}/`, 'a', 'secret');
    server.close();
    return result;
  };
  const asked = [];
  assert.strictEqual((await say((data) => { asked.push(data); return 'RTSP/1.0 401 No\r\nWWW-Authenticate: Basic realm="x"\r\n\r\n'; })).problem, 'basic');
  assert.ok(asked.every((data) => !/Authorization/.test(data)));
  assert.strictEqual((await say(() => 'x'.repeat(300000))).problem, 'failed');
});
