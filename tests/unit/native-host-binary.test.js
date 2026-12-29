'use strict';

// docs/native-https-proxy/SRS.md FR-11: the native host's `httpRequest` with
// `responseType: "base64"`. `npm run test:unit` builds the host.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HOST_JS = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const CHROME_LIMIT = 1024 * 1024;

/** Sends one httpRequest to a fresh host; all its messages up to the answer. */
function askHost(message) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOST_JS], { stdio: ['pipe', 'pipe', 'ignore'] });
    const messages = [];
    let data = Buffer.alloc(0);
    child.once('error', reject);
    child.stdout.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      while (data.length >= 4 && data.length >= 4 + data.readUInt32LE(0)) {
        const size = data.readUInt32LE(0);
        messages.push({ size, ...JSON.parse(data.subarray(4, 4 + size).toString('utf8')) });
        data = data.subarray(4 + size);
      }
      if (messages.length > 0 && messages.at(-1).type !== 'httpResponsePart') {
        child.stdin.end();
        resolve(messages);
      }
    });
    const body = Buffer.from(JSON.stringify({ command: 'httpRequest', requestId: 'r1', method: 'GET', ...message }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    child.stdin.write(Buffer.concat([header, body]));
  });
}

/** Behind Digest, as a camera. */
async function withCamera(picture, run) {
  let logins = 0;
  const server = http.createServer((req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' }).end();
      return;
    }
    logins++;
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(picture);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}/snapshot`, () => logins);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test('a picture over 1 MB arrives whole, in messages Chrome accepts', async () => {
  const picture = crypto.randomBytes(3 * 1024 * 1024 + 1);
  await withCamera(picture, async (url, logins) => {
    const messages = await askHost({ url, username: 'admin', password: 'test-only-password', responseType: 'base64' });
    const answer = messages.at(-1);
    assert.strictEqual(answer.type, 'httpResponse');
    assert.strictEqual(answer.status, 200);
    assert.strictEqual(answer.bodyEncoding, 'base64');
    assert.ok(messages.length > 1);
    messages.forEach((message) => {
      assert.strictEqual(message.requestId, 'r1');
      assert.ok(message.size < CHROME_LIMIT);
    });
    const body = messages.slice(0, -1).map((message) => message.data).join('') + answer.body;
    assert.ok(Buffer.from(body, 'base64').equals(picture));
    assert.strictEqual(logins(), 1);
  });
});

test('text answers stay as they were, and a body without end is refused', async () => {
  await withCamera(Buffer.from('{"a":1}'), async (url) => {
    const [answer] = await askHost({ url, username: 'admin', password: 'test-only-password' });
    assert.strictEqual(answer.body, '{"a":1}');
    assert.ok(!('bodyEncoding' in answer));
  });
  await withCamera(Buffer.alloc(17 * 1024 * 1024), async (url) => {
    const messages = await askHost({ url, username: 'admin', password: 'test-only-password', responseType: 'base64' });
    assert.deepStrictEqual(messages.map((message) => message.type), ['httpError']);
  });
});
