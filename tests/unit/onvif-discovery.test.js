'use strict';

// SRS FR-2.19: src/nodejs/onvifDiscovery.ts.

const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const path = require('node:path');

const { OnvifDiscovery, buildProbe, parseProbeMatch } = require(path.join(__dirname, '..', '..', 'dist', 'nodejs', 'onvifDiscovery.js'));

const ID = '11111111-2222-3333-4444-555555555555';
const answer = ({ id = ID, types = 'dn:NetworkVideoTransmitter tds:Device', scopes = 'onvif://www.onvif.org/type/video_encoder onvif://www.onvif.org/hardware/M-100 onvif://www.onvif.org/name/Front%20door', addresses = 'http://10.0.0.9/onvif/device_service' } = {}) => Buffer.from(
  `<?xml version="1.0"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="x"><SOAP-ENV:Header><wsa:RelatesTo>urn:uuid:${id}</wsa:RelatesTo></SOAP-ENV:Header><SOAP-ENV:Body><d:ProbeMatches>`
  + `<d:ProbeMatch><d:Types>${types}</d:Types><d:Scopes MatchBy="">\n ${scopes}\n</d:Scopes><d:XAddrs>${addresses}</d:XAddrs></d:ProbeMatch></d:ProbeMatches></SOAP-ENV:Body></SOAP-ENV:Envelope>`);

test('an answer: name, model and web page', () => {
  assert.deepStrictEqual(parseProbeMatch(answer(), '10.0.0.9', ID), { name: 'Front door', model: 'M-100', ip: '10.0.0.9', url: 'http://10.0.0.9/', service: 'http://10.0.0.9/onvif/device_service' });
  // Its other addresses, IPv6 for example, do not count; a port does.
  assert.strictEqual(parseProbeMatch(answer({ addresses: 'http://[fe80::1]/onvif https://10.0.0.9:8443/onvif' }), '10.0.0.9', ID).url, 'https://10.0.0.9:8443/');
  assert.strictEqual(parseProbeMatch(answer({ addresses: 'http://[fe80::1]/onvif https://10.0.0.9:8443/onvif' }), '10.0.0.9', ID).service, 'https://10.0.0.9:8443/onvif');
  const plain = parseProbeMatch(answer({ scopes: 'onvif://www.onvif.org/name/100%', types: '' }), '10.0.0.9', ID);
  assert.deepStrictEqual([plain.name, plain.model], ['100%', '']);
});

test('never a link to another address than the one that answered', () => {
  for (const addresses of ['http://evil.example/', 'javascript:alert(1)', 'http://10.0.0.9@evil.example/', 'http://user:pw@10.0.0.9/', '']) {
    assert.strictEqual(parseProbeMatch(answer({ addresses }), '10.0.0.9', ID).url, 'http://10.0.0.9/');
    assert.strictEqual(new URL(parseProbeMatch(answer({ addresses }), '10.0.0.9', ID).service).host, '10.0.0.9');
  }
  assert.strictEqual(parseProbeMatch(answer({ scopes: 'onvif://www.onvif.org/name/a%0Ab%E2%80%AEc' }), '10.0.0.9', ID).name, 'a b c');
  assert.strictEqual(parseProbeMatch(answer({ scopes: 'onvif://www.onvif.org/name/' + 'x'.repeat(5000) }), '10.0.0.9', ID).name.length, 100);
});

test('other answers are dropped', () => {
  assert.strictEqual(parseProbeMatch(answer({ id: ID.replace('1', '9') }), '10.0.0.9', ID), null);
  assert.strictEqual(parseProbeMatch(answer({ types: 'wsdp:Device pub:PrintDeviceType', scopes: 'ldap:///' }), '10.0.0.9', ID), null);
  assert.strictEqual(parseProbeMatch(Buffer.from([0, 1, 255]), '10.0.0.9', ID), null);
  assert.match(buildProbe(ID).toString(), new RegExp(`uuid:${ID}<`));
});

test('asks a device and tells its answer', async (t) => {
  const camera = dgram.createSocket('udp4');
  await new Promise((resolve) => camera.bind(0, '127.0.0.1', resolve));
  camera.on('message', (data, from) => {
    const id = /uuid:([\w-]+)</.exec(data.toString())[1];
    camera.send(answer({ id }), from.port, from.address);
  });
  let discovery;
  t.after(() => { discovery.stop(); camera.close(); });
  const device = await new Promise((resolve) => { discovery = new OnvifDiscovery(resolve, '127.0.0.1', camera.address().port); });
  assert.deepStrictEqual(device, { name: 'Front door', model: 'M-100', ip: '127.0.0.1', url: 'http://127.0.0.1/', service: 'http://127.0.0.1/onvif/device_service' });
});
