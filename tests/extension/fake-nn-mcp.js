#!/usr/bin/env node
'use strict';
// A stand-in for nn_mcp of NN_Analysis (TC-EXT-25): "stay" goes on, and tells of somebody at the third call; the rest finds all people. With tools.ckpt it has the tool `ask`, for "times".
const readline = require('readline');

let calls = 0;
const answers = process.argv.includes('--chat');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const reply = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  if (method === 'initialize') return reply({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'nn-analysis', version: 'test' } });
  if (method === 'tools/list') return reply({ tools: [{ name: 'analyze' }, { name: 'stop' }, { name: 'status' }, ...(answers ? [{ name: 'ask' }] : [])] });
  if (params.name === 'status') return reply({ content: [], structuredContent: { pictures: true } });
  if (params.name === 'stop') return reply({ content: [], structuredContent: { stopped: true } });
  if (params.name === 'ask') return reply(/too long/.test(params.arguments.question) ? { content: [{ type: 'text', text: 'the question is too long' }], isError: true }
    : { content: [], structuredContent: { answer: '17 times 23 is <b>391</b>.', worded: true, calls: [{ tool: 'calc', input: '17*23', result: '391' }, { tool: 'detect', camera: params.arguments.cameras[0].id, result: 'nothing' }] } });
  const { request, session, cameras } = params.arguments;
  if (/times|weather/.test(request)) return reply({ content: [], structuredContent: { understood: { kind: 'none' }, continues: false, cameras: [] } });
  if (request === 'crash') process.exit(3);
  const goesOn = session !== undefined || /stay/.test(request);
  if (request !== undefined) calls = 0;
  calls++;
  // Without objects there has to be a picture.
  const seen = cameras.map(({ id: camera, objects, picture }) => ({ camera, people: objects ? objects.filter(({ type }) => type === 'person') : Buffer.from(picture.data, 'base64').subarray(0, 2).toString('hex') === 'ffd8' ? [{ type: 'person', confidence: 0.9, x: 0.4, y: 0.3, width: 0.2, height: 0.5 }] : [] }));
  // Longer than one message to the browser may be.
  reply({ content: [{ type: 'text', text: 'x'.repeat(calls === 1 ? 1500000 : 1) }], structuredContent: {
    understood: { kind: goesOn ? 'loiter' : 'find', object: 'person', seconds: 300 }, continues: goesOn, ...(goesOn ? { session: 's1' } : {}),
    cameras: seen.map(({ camera, people }) => ({ id: camera, count: people.length, matches: goesOn && calls < 3 ? [] : people.map((person) => ({ ...person, id: 1, seconds: goesOn ? 301 : 0, new: !goesOn || calls === 3 })) })),
  } });
});
