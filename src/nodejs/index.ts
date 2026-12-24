'use strict';

import type { WisenetDevice } from './types/udpDiscovery';

// Package root. `require()` gives the same API as `./udpDiscovery` and starts
// nothing; `node index.js` still runs the one-round demo below (ROADMAP D4).
// For scripts use cli.ts (`wisenet-discover`) instead of parsing this output.
const udpDiscovery = require('./udpDiscovery');
const { UDPDiscovery } = udpDiscovery;

const TIMEOUT_MS = 5000;

function runDemo() {
  const discovery = new UDPDiscovery();

  discovery.on('listening', () => {
    console.log(`[UDP] Listening for camera responses on port 7711...`);
  });

  discovery.on('sent', () => {
    console.log(`[UDP] Discovery broadcast sent → 255.255.255.255:7701`);
    console.log(`[UDP] Waiting ${TIMEOUT_MS / 1000}s for responses...`);
  });

  discovery.on('scanExtConfirmed', (resp: any) => {
    console.log(`[UDP] Confirmed DEF_RES_SCAN_EXT (nMode=${resp.nMode}) from ${resp.rinfo.address} — DEF_REQ_SCAN_EXT (6) request/response round-trip verified.`);
  });

  discovery.on('device', (cam: WisenetDevice) => {
    console.log('[FOUND]', {
      name:    cam.chDeviceNameNew || cam.chDeviceName,
      ip:      cam.chIP,
      mac:     cam.chMac,
      url:     cam.url,
      rtsp:    cam.rtspUrl,
      model:   cam.modelType,
      sunapi:  !!cam.isSupportSunapi,
    });
  });

  discovery.on('error', (err: NodeJS.ErrnoException) => {
    console.error('[ERROR]', err.message);
    if (err.code === 'EACCES') {
      console.error('  → Port 7711 requires elevated privileges. Try: sudo node index.js');
    }
    process.exit(1);
  });

  discovery.on('parseError', (err: NodeJS.ErrnoException) => {
    console.warn('[WARN] Failed to parse response packet:', err.message);
  });

  discovery.start();

  setTimeout(() => {
    console.log('[UDP] Discovery complete.');
    discovery.stop();
  }, TIMEOUT_MS);
}

module.exports = udpDiscovery;

if (require.main === module) runDemo();
