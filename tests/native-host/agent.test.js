'use strict';

// The built native host with the published nn_mcp of NN_Analysis (docs/ai-requests/, AIR-5),
// without a browser, so that it also runs on Windows. Needs `npm run build` first, and
// NN_MCP=<folder with the program>, ASK_PICTURE=<jpg with one person>: get-nn-mcp.sh.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { NN_MCP, ASK_PICTURE } = process.env;
const HOST = path.join(__dirname, '..', '..', 'dist', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');

test('AIR-5: the published nn_mcp behind the native host', { skip: NN_MCP ? false : 'NN_MCP is not set', timeout: 120000 }, async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-agent-'));
  fs.cpSync(NN_MCP, path.join(data, 'WisenetIPInstaller', 'nn-analysis'), { recursive: true });
  const host = spawn(process.execPath, [HOST], { env: { ...process.env, XDG_DATA_HOME: data, LOCALAPPDATA: data, HOME: data }, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => { host.on('close', resolve); });
  t.after(async () => {
    host.stdin.end();
    await closed;
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // Windows holds the files of a program that just ended
  });

  // Native messaging: the length in 4 bytes, then JSON.
  const post = (message) => {
    const body = Buffer.from(JSON.stringify(message));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    host.stdin.write(Buffer.concat([head, body]));
  };
  const waiting = [];
  const take = (type) => new Promise((resolve, reject) => { waiting.push({ type, resolve, reject }); });
  let bytes = Buffer.alloc(0);
  host.stdout.on('data', (part) => {
    bytes = Buffer.concat([bytes, part]);
    while (bytes.length >= 4 && bytes.length >= 4 + bytes.readUInt32LE(0)) {
      const end = 4 + bytes.readUInt32LE(0);
      const message = JSON.parse(bytes.subarray(4, end).toString('utf8'));
      bytes = bytes.subarray(end);
      if (/^agent(Error|Ended)$/.test(message.type)) waiting.splice(0).forEach(({ reject }) => reject(new Error(JSON.stringify(message))));
      const at = waiting.findIndex(({ type }) => type === message.type);
      if (at >= 0) waiting.splice(at, 1)[0].resolve(message);
    }
  });

  let id = 0;
  const request = async (method, params) => {
    const answer = take('agentMessage');
    post({ command: 'agentSend', data: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const { data: line, more } = await answer;
    assert.ok(more !== true);
    const { result, error } = JSON.parse(line);
    assert.strictEqual(error, undefined);
    return result;
  };
  const call = async (name, args) => {
    const { isError, content, structuredContent } = await request('tools/call', { name, arguments: args });
    assert.ok(isError !== true, JSON.stringify(content));
    return structuredContent;
  };

  const started = take('agentStarted');
  post({ command: 'agentStart', requestId: 'agent' });
  await started;
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  const { tools } = await request('tools/list', {});
  for (const name of ['analyze', 'stop', 'status', 'ask']) assert.ok(tools.some((tool) => tool.name === name), name);
  const status = await call('status', {});
  assert.deepStrictEqual([status.understands, status.pictures, status.asks], ['model', true, true]);

  // Arithmetic is no search for `analyze`; `ask` gives the number of the calculator.
  const cameras = [{ id: '10.0.0.1/1', name: '정문', picture: { mimeType: 'image/jpeg', data: fs.readFileSync(ASK_PICTURE).toString('base64') } }];
  assert.strictEqual((await call('analyze', { request: '8 나누기 5은?', cameras })).understood.kind, 'none');
  assert.match((await call('ask', { question: '8 나누기 5은?', cameras })).answer, /1\.6/);

  // The detector of the extension, as the package has none.
  const found = await call('analyze', { request: '사람이 있는 카메라를 알려줘', cameras });
  assert.deepStrictEqual([found.understood.kind, found.understood.object, found.cameras[0].count], ['find', 'person', 1]);
});
