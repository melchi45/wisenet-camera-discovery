'use strict';

// ONVIF WS-Discovery (ROADMAP F8, docs/window-ui SRS FR-2.19): finds cameras of
// any vendor. Only for showing them: nothing here logs in, and the address of a
// device is the one that its answer came from, never one from inside the answer.

import type { RemoteInfo, Socket } from 'dgram';

const crypto = require('crypto');
const dgram = require('dgram');
const os = require('os');

const MULTICAST_ADDRESS = '239.255.255.250';
const PORT = 3702;
/** Devices answer within a moment; the sockets close after this. */
const ANSWER_MS = 5000;
/** UDP may lose the question. */
const REPEAT_MS = 500;
/** A camera that is connected later shows up without a new start. */
const INTERVAL_MS = 60000;

export interface OnvifDevice {
  name: string;
  model: string;
  ip: string;
  /** Its web page: always on `ip`. */
  url: string;
  /** Where it answers ONVIF requests: always on `ip`. */
  service: string;
}

function buildProbe(id: string): Buffer {
  return Buffer.from('<?xml version="1.0" encoding="UTF-8"?>'
    + '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing"'
    + ' xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
    + `<e:Header><w:MessageID>uuid:${id}</w:MessageID>`
    + '<w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>'
    + '<w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>'
    + '<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>', 'utf8');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The text of the first element with this name, whatever its prefix. */
function elementText(xml: string, name: string): string {
  const text = new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^<>]*)?>([^<]*)<`).exec(xml)?.[1] ?? '';
  return text.replace(/&(\w+);/g, (all, entity) => ENTITIES[entity] ?? all).trim();
}

/** `onvif://www.onvif.org/name/Front%20door` -> `Front door`. A device chose it. */
function scopeValue(scopes: string[], kind: string): string {
  const prefix = `onvif://www.onvif.org/${kind}/`;
  const raw = scopes.find((scope) => scope.toLowerCase().startsWith(prefix))?.slice(prefix.length) ?? '';
  let text = raw;
  try { text = decodeURIComponent(raw); } catch { /* not encoded */ }
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim().slice(0, 100);
}

function addressesOn(ip: string, addresses: string[]): { url: string; service: string } {
  for (const address of addresses) {
    try {
      const { hostname, protocol, host, pathname } = new URL(address);
      if (hostname === ip && /^https?:$/.test(protocol)) return { url: `${protocol}//${host}/`, service: `${protocol}//${host}${pathname === '/' ? '/onvif/device_service' : pathname}` };
    } catch { /* the next one */ }
  }
  return { url: `http://${ip}/`, service: `http://${ip}/onvif/device_service` };
}

/** null: not an answer to `id`, or not of an ONVIF device (printers use WS-Discovery too). */
function parseProbeMatch(data: Buffer, ip: string, id: string): OnvifDevice | null {
  const xml = data.toString('utf8');
  if (!elementText(xml, 'RelatesTo').toLowerCase().endsWith(id)) return null;
  const scopes = elementText(xml, 'Scopes').split(/\s+/);
  if (!/NetworkVideoTransmitter/.test(elementText(xml, 'Types')) && !scopes.some((scope) => /^onvif:\/\/www\.onvif\.org\//i.test(scope))) return null;
  return {
    name: scopeValue(scopes, 'name'), model: scopeValue(scopes, 'hardware'), ip, ...addressesOn(ip, elementText(xml, 'XAddrs').split(/\s+/)),
  };
}

function localAddresses(): string[] {
  return (Object.values(os.networkInterfaces()) as any[][]).flat()
    .filter((entry) => entry && !entry.internal && (entry.family === 'IPv4' || entry.family === 4)).map((entry) => entry.address);
}

/** Searches when started and then once a minute. `address` and `port` are for the tests. */
class OnvifDiscovery {
  private sockets: Socket[] = [];
  private closing: NodeJS.Timeout | undefined;
  private repeating: NodeJS.Timeout | undefined;
  private readonly interval: NodeJS.Timeout;

  constructor(private readonly onDevice: (device: OnvifDevice) => void, private readonly address = MULTICAST_ADDRESS, private readonly port = PORT) {
    this.interval = setInterval(() => this.search(), INTERVAL_MS);
    this.interval.unref();
    this.search();
  }

  search(): void {
    this.close();
    const id: string = crypto.randomUUID();
    const probe = buildProbe(id);
    // One for each network: the system would send a multicast to one of them only.
    const from: (string | undefined)[] = this.address === MULTICAST_ADDRESS ? localAddresses() : [undefined];
    this.sockets = from.map((local) => {
      const socket: Socket = dgram.createSocket('udp4');
      const send = () => {
        if (this.sockets.includes(socket)) socket.send(probe, this.port, this.address, () => { /* a network without a way out */ });
      };
      socket.on('error', () => this.drop(socket)); // the other networks go on
      socket.on('message', (data: Buffer, from: RemoteInfo) => {
        const device = parseProbeMatch(data, from.address, id);
        if (device !== null) this.onDevice(device);
      });
      socket.bind({ address: local, port: 0 }, () => {
        if (local !== undefined) {
          try { socket.setMulticastInterface(local); } catch { /* gone since */ }
        }
        send();
      });
      socket.on('repeat', send);
      return socket;
    });
    this.repeating = setTimeout(() => this.sockets.forEach((socket) => socket.emit('repeat')), REPEAT_MS);
    this.closing = setTimeout(() => this.close(), ANSWER_MS);
  }

  private drop(socket: Socket): void {
    this.sockets = this.sockets.filter((one) => one !== socket);
    try { socket.close(); } catch { /* closed */ }
  }

  private close(): void {
    clearTimeout(this.repeating);
    clearTimeout(this.closing);
    this.sockets.forEach((socket) => this.drop(socket));
  }

  stop(): void {
    clearInterval(this.interval);
    this.close();
  }
}

module.exports = { OnvifDiscovery, buildProbe, parseProbeMatch };
