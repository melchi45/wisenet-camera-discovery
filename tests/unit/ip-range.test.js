'use strict';

// SRS FR-2.20 (src/shared-v2/modules/ipRange.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'ipRange.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
const { addressesOf, loginRealm, searchRange } = mod.exports;

const digest = (realm) => ({ status: 401, headers: { 'www-authenticate': `Digest realm="${realm}", nonce="1", qop="auth"` } });
const open = (...ports) => [80, 443].map((port) => ({ port, state: ports.includes(port) ? 'open' : 'noAnswer' }));

test('only private ranges of at most a /16', () => {
  assert.deepStrictEqual(addressesOf(' 192.168.1.254', '192.168.2.1 '), ['192.168.1.254', '192.168.1.255', '192.168.2.0', '192.168.2.1']);
  assert.strictEqual(addressesOf('10.0.0.0', '10.0.255.255').length, 65536);
  assert.strictEqual(addressesOf('10.0.255.0', '10.1.0.255')[256], '10.1.0.0');
  assert.deepStrictEqual(addressesOf('172.31.255.255', '172.31.255.255'), ['172.31.255.255']);
  for (const [first, last] of [['10.0.0.0', '10.1.0.0'], ['10.0.0.9', '10.0.0.1'], ['8.8.8.8', '8.8.8.9'], ['172.32.0.1', '172.32.0.2'], ['127.0.0.1', '127.0.0.2'],
    ['', ''], ['10.0.0', '10.0.0.5'], ['10.0.0.1', 'camera'], ['192.168.255.255', '192.169.0.1']]) assert.strictEqual(addressesOf(first, last), null, `${first} ${last}`);
});

test('which answers can be a camera', () => {
  assert.strictEqual(loginRealm(digest('iPolis_1')), 'iPolis_1');
  assert.strictEqual(loginRealm({ status: 401, headers: { 'www-authenticate': 'Digest nonce="1"' } }), '');
  assert.strictEqual(loginRealm(digest('a\u202eb' + 'x'.repeat(200))).length, 100);
  for (const answer of [{ status: 200, headers: {} }, { status: 401, headers: {} }, { status: 401, headers: { 'www-authenticate': 'Basic realm="router"' } }, { ...digest('x'), status: 404 }]) {
    assert.strictEqual(loginRealm(answer), null);
  }
});

test('asks open ports only, HTTP first', async () => {
  const urls = [];
  const found = [];
  const ports = { '10.0.0.1': open(80, 443), '10.0.0.2': open(80, 443), '10.0.0.3': open(443), '10.0.0.4': open() };
  await searchRange(Object.keys(ports), async (ip) => ports[ip], async (url) => {
    urls.push(url);
    if (url.startsWith('http://10.0.0.2')) return { status: 302, headers: {} }; // HTTPS only
    if (url.startsWith('https://10.0.0.3')) throw new Error('reset');
    return digest('cam');
  }, new AbortController().signal, (candidate) => found.push(candidate));
  assert.strictEqual(found.length, 4);
  assert.deepStrictEqual(found.filter(Boolean).sort((a, b) => a.ip.localeCompare(b.ip)), [
    { ip: '10.0.0.1', port: '80', protocol: 'http', realm: 'cam' }, { ip: '10.0.0.2', port: '443', protocol: 'https', realm: 'cam' }]);
  assert.ok(!urls.some((url) => url.startsWith('https://10.0.0.1') || url.includes('10.0.0.4')));
  assert.ok(urls.every((url) => /^https?:\/\/[\d.]+:(80|443)\/stw-cgi\/system\.cgi\?/.test(url)));
});

test('stops, and tells when the native host is missing', async () => {
  const addresses = addressesOf('10.0.0.0', '10.0.0.255');
  const controller = new AbortController();
  let probes = 0;
  let parallel = 0;
  let most = 0;
  await searchRange(addresses, async () => {
    probes++;
    most = Math.max(most, ++parallel);
    await new Promise((resolve) => setTimeout(resolve, 2));
    parallel--;
    if (probes > 100) controller.abort();
    return open();
  }, async () => digest(''), controller.signal, () => {});
  assert.ok(probes < 200 && most === 64, `${probes} ${most}`);
  await assert.rejects(searchRange(addresses, async () => { throw new Error('host not found'); }, async () => digest(''), new AbortController().signal, () => {}), /host not found/);
});
