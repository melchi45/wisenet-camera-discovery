'use strict';

import type { WisenetDevice } from './types/udpDiscovery';

export type DeviceSummary = Record<string, string | number | boolean | null | undefined>;

/** What leaves this package about a device. A fixed list, not the raw device object: that
 *  one also carries the packet's password field, which must not end up in a
 *  file, a CI log or a webhook. */
function summarize(device: WisenetDevice): DeviceSummary {
  return {
    name: device.chDeviceNameNew || device.chDeviceName || '',
    ip: device.chIP,
    mac: device.chMac,
    subnetMask: device.chSubnetMask,
    gateway: device.chGateway,
    protocol: new URL(device.url).protocol.replace(':', ''),
    httpPort: device.nHttpPort,
    // Only an extended scan reply carries it.
    httpsPort: device.nHttpsPort === undefined ? null : device.nHttpsPort,
    url: device.url,
    rtspUrl: device.rtspUrl,
  };
}

module.exports = { summarize };
