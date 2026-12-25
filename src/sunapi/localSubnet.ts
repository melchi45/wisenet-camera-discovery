'use strict';

// Is a device outside every subnet this PC is on? (window-ui SRS FR-2.12.)
// Device replies are broadcast, so a camera left on another network's address
// still answers discovery although nothing can connect to it. Computed where
// the UDP socket is: a page can't read the PC's addresses, and only this one
// yes/no answer leaves the process, not the addresses.

const os = require('os');

function toNumber(ip: string) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

/** True/false, or undefined when it can't be told (no IPv4 network, or `ip`
 *  is not an IPv4 address). `interfaces` is a parameter for the tests. */
function isOutsideLocalSubnets(ip: string, interfaces = os.networkInterfaces()) {
  const target = toNumber(ip);
  if (target === null) return undefined;
  let known = false;
  for (const addresses of Object.values(interfaces) as any[][]) {
    for (const entry of addresses || []) {
      if (entry.internal || (entry.family !== 'IPv4' && entry.family !== 4)) continue;
      const address = toNumber(entry.address);
      const mask = toNumber(entry.netmask);
      if (address === null || mask === null) continue;
      known = true;
      // >>> 0: JavaScript's & works on signed 32-bit numbers.
      if (((address & mask) >>> 0) === ((target & mask) >>> 0)) return false;
    }
  }
  return known ? true : undefined;
}

module.exports = { isOutsideLocalSubnets };
