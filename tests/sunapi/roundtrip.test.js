'use strict';

// SUNAPI wire-format round-trip regression tests (node:test, no extra deps).
//
// These guard the byte layout of the 334-byte `DATAPACKET_V4_EXT` struct
// shared by src/sunapi/{protocol,request,response}.ts. The project has
// already hit a real "every field after chDeviceName is shifted by one byte"
// bug once -- caused by omitting Annex A's `reserved2`/`reserved3` padding
// fields from `FIELDS` (see protocol.ts's own comment). A round-trip test
// (build a packet with UdpRequest.toBuffer(), read it back with
// UdpResponse.parse()) is the cheapest way to catch any future reintroduction
// of that class of offset drift: if a field's write offset and read offset
// stop agreeing, the value no longer survives the trip.
//
// Runs against the COMPILED output (dist/nodejs/sunapi/), so `npm run
// build:node` must have run first -- the `test:unit` npm script chains it.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const distDir = path.join(__dirname, '..', '..', 'dist', 'nodejs', 'sunapi');
const { UdpRequest } = require(path.join(distDir, 'request.js'));
const { UdpResponse } = require(path.join(distDir, 'response.js'));

const NMODE = UdpResponse.NMODE;

// A device-shaped set of distinctive values. Every integer is chosen to be
// clearly distinguishable from its neighbours (and from 0) so a one-byte
// offset drift between write and read corrupts it visibly rather than
// landing on a plausible-looking collision.
const SAMPLE = {
  nMode: NMODE.DEF_RES_SCAN_EXT, // 12 -> extended tail block is present/parsed
  chMAC: '00:09:18:AA:BB:CC',
  chIP: '192.168.123.45',
  chSubnetMask: '255.255.255.0',
  chGateway: '192.168.123.1',
  chDeviceName: 'XRN-6420D',
  nPort: 4505,
  nHttpPort: 8080,
  nDevicePort: 4520,
  nTcpPort: 554,
  nUdpPort: 4521,
  nUploadPort: 4522,
  nMulticastPort: 16, // reinterpreted as MaxChannel on an extended reply
  nNetworkMode: 1,
  chDDNS: 'example.ddns.net',
  chAlias: 'Lobby NVR',
  chNewModelName: 'XRN-6420D2',
  nModelType: 3, // NVR
  nHttpMode: 1, // https
  nHttpsPort: 8443,
};

test('round-trips every field through toBuffer() -> parse() at the correct offsets', () => {
  const buf = new UdpRequest(SAMPLE).toBuffer();
  assert.strictEqual(buf.length, UdpResponse.PACKET_SIZE, 'packet must be exactly PACKET_SIZE bytes');

  const res = UdpResponse.parse(buf, { address: SAMPLE.chIP });
  assert.ok(res, 'parse() must return a response for an extended-scan nMode');

  // Integer fields past chDeviceName are exactly where the reserved2/reserved3
  // padding bug used to shift them -- assert each survives the trip intact.
  assert.strictEqual(res.nMode, SAMPLE.nMode);
  assert.strictEqual(res.nPort, SAMPLE.nPort);
  assert.strictEqual(res.nHttpPort, SAMPLE.nHttpPort);
  assert.strictEqual(res.nDevicePort, SAMPLE.nDevicePort);
  assert.strictEqual(res.nTcpPort, SAMPLE.nTcpPort);
  assert.strictEqual(res.nUdpPort, SAMPLE.nUdpPort);
  assert.strictEqual(res.nUploadPort, SAMPLE.nUploadPort);
  assert.strictEqual(res.nMulticastPort, SAMPLE.nMulticastPort);
  assert.strictEqual(res.nNetworkMode, SAMPLE.nNetworkMode);
  assert.strictEqual(res.nModelType, SAMPLE.nModelType);
  assert.strictEqual(res.nHttpMode, SAMPLE.nHttpMode);
  assert.strictEqual(res.nHttpsPort, SAMPLE.nHttpsPort);

  // String fields (null-terminated, fixed-width) round-trip too.
  assert.strictEqual(res.chMAC, SAMPLE.chMAC);
  assert.strictEqual(res.chIP, SAMPLE.chIP);
  assert.strictEqual(res.chSubnetMask, SAMPLE.chSubnetMask);
  assert.strictEqual(res.chGateway, SAMPLE.chGateway);
  assert.strictEqual(res.chDeviceName, SAMPLE.chDeviceName);
  assert.strictEqual(res.chDDNS, SAMPLE.chDDNS);
  assert.strictEqual(res.chAlias, SAMPLE.chAlias);
  assert.strictEqual(res.chNewModelName, SAMPLE.chNewModelName);
});

test('extended reply reinterprets nMulticastPort as MaxChannel', () => {
  const res = UdpResponse.parse(new UdpRequest(SAMPLE).toBuffer(), {});
  assert.strictEqual(res.isExtended, true);
  assert.strictEqual(res.MaxChannel, SAMPLE.nMulticastPort);
});

test('toLegacyDeviceObject() maps fields and derives url/rtspUrl', () => {
  const res = UdpResponse.parse(new UdpRequest(SAMPLE).toBuffer(), {});
  const dev = res.toLegacyDeviceObject();

  assert.strictEqual(dev.modelType, SAMPLE.nModelType);
  assert.strictEqual(dev.nHttpsPort, SAMPLE.nHttpsPort);
  assert.strictEqual(dev.DDNSURL, SAMPLE.chDDNS);
  assert.strictEqual(dev.chMac, SAMPLE.chMAC);
  // httpType === 1 (https) -> url uses the https scheme and https port.
  assert.strictEqual(dev.url, `https://${SAMPLE.chIP}:${SAMPLE.nHttpsPort}`);
  assert.strictEqual(dev.rtspUrl, `rtsp://${SAMPLE.chIP}:554/0/H.264/media.smp`);
});

test('http-mode device derives an http:// url with the http port', () => {
  const res = UdpResponse.parse(new UdpRequest({ ...SAMPLE, nHttpMode: 0 }).toBuffer(), {});
  const dev = res.toLegacyDeviceObject();
  assert.strictEqual(dev.url, `http://${SAMPLE.chIP}:${SAMPLE.nHttpPort}`);
});

test('parse() returns null for a non-scan exchange nMode', () => {
  // DEF_RES_APPLY_PASSWORD_ERR (24) belongs to the password-apply exchange,
  // which has a different wire struct -- parse() must refuse it, not decode
  // it as a scan reply.
  const buf = new UdpRequest({ ...SAMPLE, nMode: NMODE.DEF_RES_APPLY_PASSWORD_ERR }).toBuffer();
  assert.strictEqual(UdpResponse.parse(buf, {}), null);
});

test('parse() of a base-only (non-extended) reply leaves tail fields undefined', () => {
  // nMode=11 base scan reply: the extended tail block is absent, so chAlias
  // onward must be undefined while the base fields still decode.
  const buf = new UdpRequest({ ...SAMPLE, nMode: 11 }).toBuffer();
  const res = UdpResponse.parse(buf, {});
  assert.ok(res);
  assert.strictEqual(res.isExtended, false);
  assert.strictEqual(res.nHttpPort, SAMPLE.nHttpPort); // base field still intact
  assert.strictEqual(res.chAlias, undefined);
  assert.strictEqual(res.nHttpsPort, undefined);
});

test('parse() of a truncated extended buffer does not throw and stops cleanly', () => {
  // A packet whose nMode claims extended (12) but is cut off mid-struct: the
  // base fields decode, and every tail field from the truncation point on is
  // left undefined rather than throwing or reading out of bounds.
  const full = new UdpRequest(SAMPLE).toBuffer();
  const truncated = full.subarray(0, 200); // well past chDDNS, short of the tail
  const res = UdpResponse.parse(truncated, {});
  assert.ok(res);
  assert.strictEqual(res.nHttpPort, SAMPLE.nHttpPort);
  assert.strictEqual(res.nPasswordStatus, undefined);
});

test('parse() returns null when the addresses are not where a scan reply has them', () => {
  // Seen on a real network (#143): 5 bytes more before chMAC, so that chIP
  // begins with the last byte of the MAC address.
  const good = new UdpRequest(SAMPLE).toBuffer();
  const shifted = Buffer.concat([good.subarray(0, 19), Buffer.from('3a8f1'), good.subarray(19, good.length - 5)]);
  assert.strictEqual(UdpResponse.parse(shifted, {}), null);

  const parse = (fields) => UdpResponse.parse(new UdpRequest({ ...SAMPLE, ...fields }).toBuffer(), {});
  for (const chIP of ['', '4A', '192.168.1', '192.168.1.256', '192.168.1.1.1']) assert.strictEqual(parse({ chIP }), null, chIP);
  for (const chMAC of ['3a800:09:18:AA:BB', '00:09:18:AA:BB', 'xyz']) assert.strictEqual(parse({ chMAC }), null, chMAC);
  assert.strictEqual(UdpResponse.parse(Buffer.from([NMODE.DEF_RES_SCAN_EXT]), {}), null);
});

test('parse() keeps a device without a MAC address, or with another way to write it', () => {
  for (const chMAC of ['', '00:00:00:00:00:00', '00-09-18-aa-bb-cc', '000918AABBCC']) {
    assert.strictEqual(UdpResponse.parse(new UdpRequest({ ...SAMPLE, chMAC }).toBuffer(), {})?.chMAC, chMAC);
  }
});
