'use strict';

// docs/ai-requests/TC.md AIR-1 to AIR-3 (src/shared-v2/modules/agent/).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const load = (name) => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'agent', name)], bundle: true, write: false, format: 'cjs', target: 'es2020',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
};

test('AIR-1: the MCP client', async () => {
  const { McpClient } = load('mcpClient.ts');
  const sent = [];
  let isClosed = false;
  const transport = { send: (line) => sent.push(JSON.parse(line)), close: () => { isClosed = true; }, listen: (listener) => Object.assign(transport, listener) };
  const client = new McpClient(transport);
  const answer = (result, id = sent.at(-1).id) => transport.onLine(JSON.stringify({ jsonrpc: '2.0', id, result }));
  const tick = () => new Promise((resolve) => { setImmediate(resolve); });

  const connecting = client.connect('1.2.3');
  assert.deepStrictEqual([sent[0].method, sent[0].params.clientInfo.version], ['initialize', '1.2.3']);
  answer({ protocolVersion: '2025-03-26', serverInfo: { name: 'nn', version: '9' }, capabilities: {} });
  await tick();
  assert.deepStrictEqual(sent.slice(1).map(({ method }) => method), ['notifications/initialized', 'tools/list']);
  answer({ tools: [{ name: 'analyze' }, { nothing: 1 }] });
  assert.deepStrictEqual(await connecting, [{ name: 'analyze' }]);
  assert.deepStrictEqual(client.server, { name: 'nn', version: '9' });

  // Two at once, answered in the other order; what is not of the protocol is passed over.
  const [first, second] = [client.call('a', { x: 1 }), client.call('b', {})];
  const [a, b] = sent.slice(-2);
  assert.deepStrictEqual(a.params, { name: 'a', arguments: { x: 1 } });
  transport.onLine('not json');
  answer({ content: [{ type: 'text', text: 'only text' }] }, b.id);
  answer({ structuredContent: { n: 1 } }, a.id);
  answer({ structuredContent: { n: 2 } }, a.id); // again
  assert.deepStrictEqual([await first, await second], [{ n: 1 }, { text: 'only text' }]);

  const refused = client.call('a', {});
  answer({ isError: true, content: [{ type: 'text', text: 'no such session' }] });
  await assert.rejects(refused, /no such session/);
  const unknown = client.call('a', {});
  transport.onLine(JSON.stringify({ jsonrpc: '2.0', id: sent.at(-1).id, error: { code: -32602, message: 'unknown tool' } }));
  await assert.rejects(unknown, /unknown tool/);

  // The server asks: only a ping is answered.
  transport.onLine('{"jsonrpc":"2.0","id":"p","method":"ping"}');
  assert.deepStrictEqual(sent.at(-1), { jsonrpc: '2.0', id: 'p', result: {} });
  transport.onLine('{"jsonrpc":"2.0","id":7,"method":"roots/list"}');
  assert.strictEqual(sent.at(-1).error.code, -32601);

  let ended = '';
  client.onEnd = (reason) => { ended = reason; };
  const lost = client.call('a', {});
  transport.onEnd('ended (1)');
  await assert.rejects(lost, /ended \(1\)/);
  assert.strictEqual(ended, 'ended (1)');
  await assert.rejects(client.call('a', {}), /closed/);
  client.close();
  assert.strictEqual(isClosed, true);

  const old = new McpClient(transport);
  const wrong = old.connect('1');
  answer({ protocolVersion: '1999-01-01' });
  await assert.rejects(wrong, /MCP 1999-01-01/);
  old.close();
});

test('AIR-2: an answer of the program is checked', () => {
  const { readAnswer } = load('programAnswer.ts');
  for (const nothing of [null, {}, { understood: { kind: 'delete' } }, { cameras: 'x' }]) assert.deepStrictEqual(readAnswer(nothing), { kind: 'none', object: '', seconds: 0, session: '', needsVectors: false, cameras: [] });
  const answer = readAnswer({
    understood: { kind: 'same', object: 'person' }, continues: true, session: 's1', needsVectors: true,
    cameras: [{ id: 'a', count: 1, matches: [{ type: 'person', confidence: 9, x: -1, y: 0.5, width: 'w', height: 2, seconds: 3, new: true, likeness: 0.8, like: { camera: 'b' } }] }],
  });
  assert.deepStrictEqual(answer.cameras[0].matches[0], { type: 'person', confidence: 1, x: 0, y: 0.5, width: 0, height: 1, seconds: 3, isNew: true, likeness: 0.8, like: 'b' });
  assert.deepStrictEqual([answer.session, answer.needsVectors], ['s1', true]);
  assert.strictEqual(readAnswer({ understood: { kind: 'find' }, session: 's1' }).session, ''); // it does not go on
});

test('AIR-4: a sentence of the program is checked', () => {
  const { readSentence } = load('programAnswer.ts');
  for (const nothing of [null, {}, { answer: ' ' }, { answer: 7 }, { calls: [] }]) assert.strictEqual(readSentence(nothing), null);
  assert.deepStrictEqual(readSentence({ answer: ' 17 times 23 is 391. ', calls: [{ tool: 'calc', input: '17*23', result: '391' }] }), { text: '17 times 23 is 391.', cameras: [], sums: ['17*23 = 391'] });
  assert.deepStrictEqual(readSentence({ answer: 'I see 3 people.', calls: [{ tool: 'detect', camera: 'a' }, { camera: 'a' }, { camera: 4 }, null, { camera: 'b' }] }).cameras, ['a', 'b']);
  assert.deepStrictEqual(readSentence({ answer: 'x'.repeat(9000), calls: 'y' }), { text: 'x'.repeat(2000), cameras: [], sums: [] });
});

test('AIR-3: requests to other services', () => {
  const { makeRequest, textOf, serviceUrl, SERVICES } = load('services.ts');
  const cameras = [{ letter: 'A', name: 'Gate "1"', jpeg: 'AAAA', objects: [{ type: 'person', confidence: 0.9, x: 0, y: 0, width: 1, height: 1, track: 4, vector: [1, 2] }] }, { letter: 'B', name: 'Yard', jpeg: 'BBBB', objects: null }];
  const claude = makeRequest({ id: 'claude', url: '', model: 'm', key: 'k' }, 'who?', cameras);
  assert.strictEqual(claude.headers['x-api-key'], 'k');
  assert.deepStrictEqual(claude.body.messages[0].content.map(({ type }) => type), ['text', 'image', 'text', 'image', 'text']);
  assert.deepStrictEqual(claude.body.messages[0].content[3].source, { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' });
  for (const id of ['gemini', 'chatgpt', 'muse', 'other']) {
    const { headers, body } = makeRequest({ id, url: '', model: 'm', key: 'k' }, 'who?', cameras);
    assert.strictEqual(headers.Authorization, 'Bearer k');
    assert.deepStrictEqual(body.messages.map(({ role }) => role), ['system', 'user']);
    assert.strictEqual(body.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,AAAA');
  }
  assert.ok(!('Authorization' in makeRequest({ id: 'other', url: '', model: 'm', key: '' }, 'x', cameras).headers)); // one on this PC
  // Track numbers and the vectors of clothes and shape stay here.
  assert.doesNotMatch(JSON.stringify(claude.body), /vector|track/);

  assert.strictEqual(textOf({ content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: ' A ' }] }), 'A');
  assert.strictEqual(textOf({ choices: [{ message: { content: 'B' } }] }), 'B');
  assert.strictEqual(textOf(null), '');

  assert.ok(Object.values(SERVICES).every(({ url }) => url === '' || serviceUrl(url) === url));
  assert.strictEqual(serviceUrl('http://localhost:11434/v1/chat/completions'), 'http://localhost:11434/v1/chat/completions');
  for (const wrong of ['', 'x', 'http://10.0.0.5/v1', 'https://me:secret@host/', 'file:///x', 'http://localhost.evil.example/']) assert.strictEqual(serviceUrl(wrong), null, wrong);
});
