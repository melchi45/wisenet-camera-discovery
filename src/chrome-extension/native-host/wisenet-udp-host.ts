#!/usr/bin/env node
// Native messaging host for the Wisenet IP Installer extension.
//
// Manifest V3 extensions cannot open raw UDP sockets (chrome.sockets.udp
// was a Chrome Apps API) or parse SUNAPI's binary reply format themselves
// (no `Buffer`/`dgram` in a service worker or a plain extension page), so
// this host does both on the extension's behalf: broadcasts the
// discovery request, and parses every reply with ../../sunapi/response.ts
// (the same parser nodejs/udpDiscovery.ts uses) before relaying it to the
// extension as a plain device object — see scripts/socket.ts there, which
// used to re-implement this same 334-byte struct decode by hand.
//
// src/sunapi/ is NOT inside src/chrome-extension/ or src/nodejs/: it's
// the wire-format implementation shared by this native host and the
// standalone nodejs/ npm package, without this host having to depend on
// nodejs/'s internal layout (nodejs/ has its own package.json — see
// sunapi/README.md). It sits one level above src/chrome-extension/,
// hence '../../sunapi/' here (this file is nested one directory deeper —
// src/chrome-extension/native-host/ — than src/nodejs/udpDiscovery.ts's
// own '../sunapi/').
//
// Messages from the extension:
//   { command: "start", receivePort, sendPort, broadcastAddress }
//   { command: "broadcast" }  re-send the discovery payload
//   { command: "stop" }       close the socket
//   { command: "httpRequest", requestId, method, url, headers, body, username, password, responseType }
//     performs a SUNAPI HTTP(S) request on the extension's behalf, bypassing
//     browser TLS certificate validation — see below and
//     docs/native-https-proxy/ at the repo root for the full design/spec.
//   { command: "tcpProbe", requestId, host, ports }
//     tells which TCP ports of a device accept a connection, and how fast.
//   { command: "accountEncrypt", requestId, mac, username, password }
//   { command: "accountDecrypt", requestId, mac, data }
//     a device's account to encrypted text and back, with a key that stays on
//     this computer -- see accountVault.ts and docs/saved-accounts/.
//   { command: "onvifProfiles", requestId, url, username, password }
//     answered by { type: "onvifProfiles", requestId, profiles } or with a problem, see onvifMedia.ts
//   { command: "rtspOpen", connectionId, url, username, password }
//     as wsOpen, for a plain rtsp:// address, see rtspRelay.ts
//   { command: "wsOpen", connectionId, url }
//     opens a WebSocket (ws:// or wss://) to the RTSP-over-WebSocket
//     streaming server on the extension's behalf, also bypassing browser
//     TLS certificate validation — the video-streaming counterpart to
//     httpRequest above. One connectionId per active stream.
//   { command: "wsSend", connectionId, data }
//     sends one binary frame (base64) on an already-open connection.
//   { command: "wsClose", connectionId }
//     closes the connection.
//   { command: "discoveryServerStart", port, allowedOrigins, token }
//     starts (or restarts with the new config) the opt-in local WebSocket
//     discovery server on ws://127.0.0.1:<port>/discover -- see the
//     "Local WebSocket discovery server" section below and
//     docs/local-ws-discovery-server/ at the repo root.
//   { command: "deviceChecksSave", requestId, checks } / { command: "deviceChecksClear", requestId }
//     results of "Check devices" for the MCP server -> deviceChecksDone or deviceChecksError
//   { command: "analysisSave", requestId, results } / { command: "analysisClear", requestId }
//     results of the video analysis for the MCP server -> the same answers
//   { command: "deviceSnapshotSave", requestId, snapshot } / { command: "deviceSnapshotsClear", requestId }
//     a picture for the MCP server, same answers
//   { command: "onvifStart" } / { command: "onvifStop" }
//     also searches for cameras of any vendor over ONVIF, see onvifDiscovery.ts
//   { command: "changeWatchStart" } / { command: "changeWatchStop" }
//     tells changed devices, see startChangeWatch()
//   { command: "outageWatchStart" } / { command: "outageWatchStop" }
//     keeps when devices stopped and began to answer, in a file, see startOutageWatch()
//   { command: "outagesRead", requestId } / { command: "outagesClear", requestId }
//   { command: "eventWatchSet", cameras: [{ mac, url, account }] }
//     asks these cameras for their events from now on, see eventWatch.ts
//   { command: "webhookSend", url, message, isTest }
//     POSTs the message as JSON to this address, see sendToWebhook()
//   { command: "webhookStop" }  drops what waits
//   { command: "timeLapseSet", cameras: [{ mac, url, account, channel }], folder, seconds, from, to }
//     takes pictures of these cameras from now on, see timeLapse.ts
//   { command: "timeLapseList", requestId, folder }
//     answered by { type: "recordingDone", requestId, url, lapses }
//   { command: "discoveryServerStop" }
//     stops it and disconnects every client.
//
// Messages to the extension:
//   { type: "started", receivePort }
//   { type: "device", device: {...} }  a parsed camera/NVR reply
//   { type: "error", message }
//   { type: "httpResponse", requestId, status, statusText, headers, body, bodyEncoding? }
//   { type: "httpResponsePart", requestId, data }   base64 body before its httpResponse
//   { type: "httpError", requestId, message }
//   { type: "tcpProbeResult", requestId, ports: [{ port, state, ms? }] }
//                                                    state: open, closed or noAnswer
//   { type: "tcpProbeError", requestId, message }
//   { type: "accountEncrypted", requestId, data }
//   { type: "accountDecrypted", requestId, username, password }
//   { type: "accountError", requestId, message }
//   { type: "wsOpen", connectionId }               the connection is open
//   { type: "wsMessage", connectionId, data }       one binary frame (base64)
//   { type: "wsError", connectionId, message }      the connection failed
//   { type: "wsClose", connectionId, code, reason } the connection closed
//   { type: "discoveryServerStarted", port, mcp }    listening (actual port); mcp: { command, args }
//                                                    starts this program as an MCP server, and its
//                                                    `path` is that of the MCP server over HTTP;
//                                                    `tokenFile`: the program finds the token itself
//   { type: "onvifDevice", device: { name, model, ip, url } }   only to the extension
//   { type: "outages", requestId, log }              see nodejs/outageLog.ts
//   { type: "deviceChange", change }                 as in the MCP tool list_changes
//   { type: "cameraEvent", mac, event: { name, channel } }   an event began
//   { type: "eventWatchState", mac, state }          see WatchState in eventWatch.ts
//   { type: "webhookResult", code }                 '' when the message arrived, "invalid" for an address that can't be used
//   { type: "timeLapseState", mac, state, at, reason } see LapseState in timeLapse.ts
//   { type: "discoveryServerStopped" }               stopped on request
//   { type: "discoveryServerError", code, message }  failed to listen
//                                                    (e.g. code "EADDRINUSE")
//
// With the argument `--mcp` it is an MCP server for AI apps instead, and none
// of these messages exist: see ../../nodejs/mcpServer.ts.
//
// Replies that aren't a scan response (RSA key exchange, password-apply,
// etc. — see protocol.js's NON_SCAN_RESPONSE_MODES), or that have no valid
// addresses, are silently dropped rather than relayed: UdpResponse.parse()
// returns null for a packet with another struct.

'use strict';

import type { Socket as UdpSocket } from 'dgram';
import type { ClientRequest, IncomingMessage, Server as HttpServer, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import {
  cleanUpRecordings, closeRecording, closeRecordingFolder, defaultFolder, openRecording, openRecordingFolder, writeRecording, writeRecordingFile,
} from './recordingFiles';
import { evidenceKey } from './recordingEvidence';
import { lapsesIn, listRecordings } from './recordingLibrary';
import { EventWatch } from './eventWatch';
import type { Account, Answer } from './cameraSession';
import { OnvifError, readProfiles } from './onvifMedia';
import { RtspRelay } from './rtspRelay';
import { TimeLapse } from './timeLapse';
import fs from 'fs';
import { OutageLog, readLog } from '../../nodejs/outageLog';
import { agentFolder, isAgentInstalled, sendToAgent, startAgent, stopAgent } from './agentProgram';
import type { WebSocket as WebSocketConnection, WebSocketServer } from 'ws';
import type { DeviceSummary } from '../../nodejs/deviceSummary';
import type { LocalServer } from '../../nodejs/localServerFile';
import type { BroadcastResult, McpHttp } from './mcpHttp';

// Types only: this file compiles with "strict": true, and none of it is in
// the output. A message from the extension is JSON from another process, so
// its fields stay `any` and are checked where they are used.
type HostMessage = Record<string, any>;

interface DiscoveryConfig {
  receivePort: number;
  sendPort: number;
  broadcastAddress: string;
}

interface ProxyRequest {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** For pictures: `body` of the response in base64 instead of UTF-8 text. */
  base64?: boolean;
  /** Not in the log: asked every few seconds. */
  isQuiet?: boolean;
}

interface ProxyResponse {
  status?: number;
  statusText?: string;
  headers: IncomingMessage['headers'];
  body: string;
}

// Either an error or a response, so checking `err` settles which one it is.
type ProxyResult = [err: Error, res: null] | [err: null, res: ProxyResponse];
type ProxyCallback = (...result: ProxyResult) => void;

type DiscoveryClient = WebSocketConnection & { isAlive?: boolean };

interface DiscoveryServerState {
  httpServer: HttpServer;
  wss: WebSocketServer;
  clients: Set<DiscoveryClient>;
  pingTimer: NodeJS.Timeout | null;
  allowedOrigins: string[];
  token: string;
  mcp: McpHttp;
  /** What this server wrote for MCP servers on this computer. */
  written: LocalServer | null;
}

const dgram = require('dgram');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const WebSocket = require('ws');
const { UdpResponse } = require('../../sunapi/response');
const { isOutsideLocalSubnets } = require('../../sunapi/localSubnet');
const { UdpRequest, NMODE } = require('../../sunapi/request');
const { encryptAccount, decryptAccount } = require('./accountVault');
const path = require('path');
const { createMcpHttp, HostDevices } = require('./mcpHttp');
const { McpWatch } = require('../../nodejs/mcpWatch');
const { lastDevicesFile } = require('../../nodejs/lastDevices');
const { saveDeviceChecks, clearDeviceChecks } = require('../../nodejs/deviceChecks');
const { saveAnalysis, clearAnalysis } = require('../../nodejs/analysisResults');
const { readSnapshots, saveSnapshot, clearSnapshots } = require('../../nodejs/deviceSnapshots');
const { OnvifDiscovery } = require('../../nodejs/onvifDiscovery');
const { forModel } = require('../../nodejs/mcpDevices');
const { Webhook } = require('../../nodejs/webhook');
const { dataFolder, writePrivate, writeLocalServer, removeLocalServer } = require('../../nodejs/localServerFile');
const { isPrivateAddress, probePort } = require('../../nodejs/portTest');

// §3.4.1 "Request" — nMode = DEF_REQ_SCAN_EXT (6), the spec-documented
// IP-Scan broadcast opcode, built fresh (new chPacketID) on every
// broadcast() call the same way nodejs/udpDiscovery.js's _sendDiscovery()
// does. This replaces a hardcoded legacy 262-byte packet (nMode=1,
// captured from this extension's original Chrome App) that predates the
// 334-byte DATAPACKET_V4_EXT struct sunapi/protocol.js implements — the
// two aren't different field values of the same struct, they're
// different struct sizes entirely, so UdpRequest could never have
// reproduced that exact packet.
//
// KNOWN RISK, accepted deliberately rather than missed: a prior
// side-by-side test (see nodejs/README.md "Request/Response classes")
// found nMode=6 can draw replies from a much broader, largely unrelated
// portion of the network compared to the legacy nMode=1 packet. If that
// turns out to be a problem here too, the fix is reverting this file to
// send a fixed nMode=1 buffer again (`UdpRequest.NMODE` doesn't need to
// change either way — passing `{ nMode: 1 }` to `new UdpRequest(...)`
// still emits the 334-byte struct, not the old 262-byte one, so a true
// revert means restoring the literal historical buffer, not just this
// opcode).
function buildDiscoveryPacket() {
  return new UdpRequest({ nMode: NMODE.DEF_REQ_SCAN_EXT }).toBuffer();
}

let sock: UdpSocket | null = null;
let config: DiscoveryConfig | null = null;

// Chrome ends the connection, and with it this process, on a longer message.
// One process serves several cameras (ROADMAP M9), so only the request or
// stream that the message is for fails.
const MAX_MESSAGE_BYTES = 1024 * 1024;

function refuseTooLarge(message: HostMessage, size: number) {
  const { requestId, connectionId } = message;
  const text = 'message of ' + size + ' bytes is larger than Chrome allows (' + MAX_MESSAGE_BYTES + ')';
  process.stderr.write('[wisenet-udp-host] ' + message.type + ': ' + text + '\n');
  if (requestId !== undefined) {
    sendMessage({ type: 'httpError', requestId, message: text });
  } else if (connectionId !== undefined) {
    // A stream with a hole in it is of no use.
    wsConnections.get(connectionId)?.terminate();
    sendMessage({ type: 'wsError', connectionId, message: text });
  }
}

function sendMessage(message: HostMessage) {
  const payload = Buffer.from(JSON.stringify(message), 'utf8');
  if (payload.length > MAX_MESSAGE_BYTES) {
    refuseTooLarge(message, payload.length);
    return;
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  process.stdout.write(Buffer.concat([header, payload]));
}

function sendError(err: any) {
  sendMessage({ type: 'error', message: String(err && err.message ? err.message : err) });
}

// --- SUNAPI HTTP(S) proxy ("httpRequest" command) ---
//
// This exists so window.ts can talk to a camera/NVR whose HTTPS certificate
// is self-signed without the browser rejecting the request outright
// (ERR_CERT_AUTHORITY_INVALID) — see docs/native-https-proxy/DESIGN.md.
// This process runs outside the browser's TLS trust store entirely, so
// `rejectUnauthorized: false` here only affects requests this host itself
// makes, not the browser's own certificate handling anywhere else.
//
// SAFETY RAIL: only proxies to a literal RFC1918/loopback/link-local IP —
// never a hostname or a public IP. Without this, an opt-in "ignore TLS
// errors for my LAN camera" feature would otherwise become a general
// "fetch any URL while ignoring TLS errors" primitive for anything able to
// reach this native host, which is not the intent (see
// docs/native-https-proxy/SRS.md's non-functional requirements).
const isAllowedProxyHost: (hostname: string) => boolean = isPrivateAddress;

// Parses an RFC 7616 `WWW-Authenticate: Digest ...` challenge header into
// its key/value directives (realm, nonce, qop, opaque, algorithm, ...).
function parseWWWAuthenticateDigest(header: string) {
  const result: Record<string, string> = {};
  const re = /(\w+)=("([^"]*)"|[^,]*)/g;
  let m;
  while ((m = re.exec(header)) !== null) {
    result[m[1]] = m[3] !== undefined ? m[3] : m[2].trim();
  }
  return result;
}

function digestHash(algorithm: string | undefined, text: string) {
  const alg = (algorithm || 'MD5').toUpperCase().replace('-SESS', '');
  const nodeAlg = alg === 'SHA-256' || alg === 'SHA256' ? 'sha256' : 'md5';
  return crypto.createHash(nodeAlg).update(text, 'utf8').digest('hex');
}

// Builds the `Authorization: Digest ...` header for one challenge/response
// round (RFC 7616 §3.4) — the same algorithm the vendored
// @melchi45/rtsp-over-websocket player does in-browser (XO.digestSchema /
// setDigestHeader), reimplemented here in Node since those are private,
// minified internals of that package and not exported for reuse.
function buildDigestAuthHeader({ method, uri, username, password, challenge, count = 1 }: {
  method: string;
  uri: string;
  username: string;
  password: string;
  challenge: Record<string, string>;
  /** How often this challenge was used, with this one. */
  count?: number;
}) {
  const realm = challenge.realm || '';
  const nonce = challenge.nonce || '';
  const qop = challenge.qop ? challenge.qop.split(',')[0].trim() : undefined;
  const nc = count.toString(16).padStart(8, '0');
  const cnonce = crypto.randomBytes(8).toString('hex');

  const ha1 = digestHash(challenge.algorithm, `${username}:${realm}:${password}`);
  const ha2 = digestHash(challenge.algorithm, `${method}:${uri}`);
  const response = qop
    ? digestHash(challenge.algorithm, `${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : digestHash(challenge.algorithm, `${ha1}:${nonce}:${ha2}`);

  let header = `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`;
  if (qop) header += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
  if (challenge.opaque) header += `, opaque="${challenge.opaque}"`;
  if (challenge.algorithm) header += `, algorithm=${challenge.algorithm}`;
  return header;
}

// No response within this long, a LAN device should never actually take —
// exists so a black-holed/firewalled connection (Node's http/https clients
// have no default timeout) surfaces as a real httpError instead of leaving
// the extension's request pending forever. See
// docs/native-https-proxy/SRS.md's "Constraints" and
// nativeSunapiClient.ts's matching client-side REQUEST_TIMEOUT_MS.
const HTTP_REQUEST_TIMEOUT_MS = 15000;

// Chrome ends the connection to a host that sends a message over 1 MB, and a
// picture of a 4K camera can be larger. So a base64 body goes out in parts.
const BINARY_BODY_MAX_BYTES = 16 * 1024 * 1024;
const BINARY_PART_CHARS = 512 * 1024;

function sendHttpResponse(requestId: string, res: ProxyResponse, base64: boolean) {
  let { body } = res;
  if (base64) {
    for (; body.length > BINARY_PART_CHARS; body = body.slice(BINARY_PART_CHARS)) {
      sendMessage({ type: 'httpResponsePart', requestId, data: body.slice(0, BINARY_PART_CHARS) });
    }
  }
  sendMessage({
    type: 'httpResponse', requestId, status: res.status, statusText: res.statusText, headers: res.headers, body,
    ...(base64 ? { bodyEncoding: 'base64' } : {}),
  });
}

// One HTTP(S) round trip. `callback(err, response)` — response is
// `{status, statusText, headers, body}` (body a utf8 string, or base64 when asked for).
// `callback` is guaranteed to fire exactly once (guarded against the
// error/timeout paths racing a response that arrives around the same
// moment).
function performHttpRequest({ method, url, headers, body, base64, isQuiet }: ProxyRequest, callback: ProxyCallback) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (err: any) {
    callback(new Error('invalid url: ' + (err && err.message ? err.message : err)), null);
    return;
  }
  if (!isAllowedProxyHost(parsed.hostname)) {
    callback(new Error(
      'refusing to proxy to "' + parsed.hostname + '": only a literal ' +
      'private/loopback/link-local IP address may be used with the HTTPS proxy'
    ), null);
    return;
  }

  let settled = false;
  const settle = (err: Error | null, res: ProxyResponse | null) => {
    if (settled) return;
    settled = true;
    (callback as typeof settle)(err, res);
  };

  if (!isQuiet) process.stderr.write('[wisenet-udp-host] httpRequest ' + (method || 'GET') + ' ' + url + '\n');

  const lib = parsed.protocol === 'https:' ? https : http;
  const req = lib.request({
    method: method || 'GET',
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
    path: parsed.pathname + parsed.search,
    headers: Object.assign({}, headers),
    // The whole point of this proxy: this device runs its own trust
    // decision (the user opted in from window.ts), not the browser's.
    rejectUnauthorized: false,
  }, (res: IncomingMessage) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (base64 && size > BINARY_BODY_MAX_BYTES) req.destroy(new Error('response is larger than ' + BINARY_BODY_MAX_BYTES + ' bytes'));
    });
    res.on('end', () => {
      if (!isQuiet) process.stderr.write('[wisenet-udp-host] httpRequest ' + url + ' -> ' + res.statusCode + '\n');
      settle(null, {
        status: res.statusCode,
        statusText: res.statusMessage,
        headers: res.headers,
        body: Buffer.concat(chunks).toString(base64 ? 'base64' : 'utf8'),
      });
    });
  });
  req.setTimeout(HTTP_REQUEST_TIMEOUT_MS, () => {
    req.destroy(new Error('request to ' + url + ' timed out after ' + HTTP_REQUEST_TIMEOUT_MS + 'ms'));
  });
  req.on('error', (err: NodeJS.ErrnoException) => {
    if (!isQuiet) process.stderr.write('[wisenet-udp-host] httpRequest ' + url + ' failed: ' + (err && err.message ? err.message : err) + '\n');
    settle(err, null);
  });
  if (body) req.write(body);
  req.end();
}

// Handles one `{command: "httpRequest", ...}` message end-to-end, including
// a single Digest-auth challenge/retry round if the device asks for one
// (SUNAPI devices default to Digest auth) — the extension always gets back
// exactly one `httpResponse`/`httpError` per `requestId`, after the
// `httpResponsePart`s of a large base64 body.
function handleHttpRequest(message: HostMessage) {
  const { requestId, method, url, headers, body, username, password } = message;
  const base64 = message.responseType === 'base64';
  if (!requestId || !url) {
    sendMessage({ type: 'httpError', requestId, message: 'httpRequest requires "requestId" and "url"' });
    return;
  }

  performHttpRequest({ method, url, headers, body, base64 }, (err, res) => {
    if (err) {
      sendMessage({ type: 'httpError', requestId, message: String(err && err.message ? err.message : err) });
      return;
    }

    const wwwAuthenticate = res.headers && res.headers['www-authenticate'];
    if (res.status === 401 && wwwAuthenticate && /^digest/i.test(wwwAuthenticate) && username) {
      const challenge = parseWWWAuthenticateDigest(wwwAuthenticate);
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch (parseErr: any) {
        sendMessage({ type: 'httpError', requestId, message: String(parseErr && parseErr.message ? parseErr.message : parseErr) });
        return;
      }
      const authHeader = buildDigestAuthHeader({
        method: method || 'GET',
        uri: parsedUrl.pathname + parsedUrl.search,
        username,
        password: password || '',
        challenge,
      });
      const retryHeaders = Object.assign({}, headers, { Authorization: authHeader });
      performHttpRequest({ method, url, headers: retryHeaders, body, base64 }, (retryErr, retryRes) => {
        if (retryErr) {
          sendMessage({ type: 'httpError', requestId, message: String(retryErr && retryErr.message ? retryErr.message : retryErr) });
          return;
        }
        sendHttpResponse(requestId, retryRes, base64);
      });
      return;
    }

    sendHttpResponse(requestId, res, base64);
  });
}

// --- RTSP-over-WebSocket streaming proxy ("wsOpen"/"wsSend"/"wsClose") ---
//
// Same rationale and safety rail as the HTTP(S) proxy above
// (isAllowedProxyHost), for the actual video streaming connection
// (wss://<camera>/StreamingServer) — see docs/native-https-proxy/DESIGN.md.
// Unlike httpRequest, this is a long-lived, continuous, bidirectional
// connection, so the protocol is connectionId-keyed rather than
// requestId/one-shot: one wsOpen per active stream, followed by any number
// of wsSend/wsMessage frames until a wsClose (from either side).
/** A WebSocket, or a plain RTSP connection (rtspOpen). */
type StreamConnection = Pick<WebSocketConnection, 'close' | 'terminate'> & { send(data: Buffer, options: { binary: boolean }): void };
const wsConnections = new Map<string, StreamConnection>(); // by connectionId

const WS_CONNECT_TIMEOUT_MS = 15000;

// --- Port test ("tcpProbe" command) ---
//
// Connects and closes at once; nothing is sent. Same rail as the proxies
// (private addresses only), and a few ports per request: it answers "is this
// camera's web server up", and is no port scanner.
const TCP_PROBE_MAX_PORTS = 8;

async function handleTcpProbe({ requestId, host, ports }: HostMessage) {
  const valid = typeof host === 'string' && isAllowedProxyHost(host) && Array.isArray(ports)
    && ports.length > 0 && ports.length <= TCP_PROBE_MAX_PORTS
    && ports.every((port: unknown) => typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535);
  if (!requestId || !valid) {
    sendMessage({ type: 'tcpProbeError', requestId, message: 'tcpProbe requires "requestId", a private/loopback/link-local IP address and 1 to ' + TCP_PROBE_MAX_PORTS + ' ports' });
    return;
  }
  sendMessage({ type: 'tcpProbeResult', requestId, ports: await Promise.all(ports.map((port: number) => probePort(host, port))) });
}

function handleWsOpen(message: HostMessage) {
  // `username`/`password` are optional (added for the SUNAPI WebSocket
  // DataStream, wss://<camera>/ws/datastream -- SIP call status, see
  // src/shared-v2/modules/sipCallStatusSocket.ts). That endpoint answers the
  // upgrade request with `401` + `WWW-Authenticate: Digest`, which a browser
  // WebSocket cannot answer at all (no Authorization header API, and -- verified
  // live on Edge Canary 161 -- neither URL userinfo, a prior XHR digest, nor
  // chrome.webRequest.onAuthRequired gets a WebSocket handshake through). The
  // RTSP /StreamingServer connection sends no credentials and is unaffected:
  // it never gets a 401, so the retry below never triggers for it.
  const { connectionId, url, username, password } = message;
  if (!connectionId || !url) {
    sendMessage({ type: 'wsError', connectionId, message: 'wsOpen requires "connectionId" and "url"' });
    return;
  }
  if (wsConnections.has(connectionId)) {
    sendMessage({ type: 'wsError', connectionId, message: 'connectionId already in use' });
    return;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch (err: any) {
    sendMessage({ type: 'wsError', connectionId, message: 'invalid url: ' + (err && err.message ? err.message : err) });
    return;
  }
  if (!isAllowedProxyHost(parsed.hostname)) {
    sendMessage({
      type: 'wsError',
      connectionId,
      message: 'refusing to proxy to "' + parsed.hostname + '": only a literal ' +
        'private/loopback/link-local IP address may be used with the WebSocket proxy'
    });
    return;
  }

  // The whole point of this proxy: this device runs its own trust
  // decision (the user opted in from window.ts), not the browser's — same
  // as performHttpRequest()'s rejectUnauthorized: false above.
  const connectTimeoutId = setTimeout(() => {
    sendMessage({ type: 'wsError', connectionId, message: 'connect to ' + url + ' timed out after ' + WS_CONNECT_TIMEOUT_MS + 'ms' });
    const pending = wsConnections.get(connectionId);
    wsConnections.delete(connectionId);
    try { if (pending) pending.terminate(); } catch (err: any) { /* already gone */ }
  }, WS_CONNECT_TIMEOUT_MS);

  // One Digest retry at most: the first attempt goes out without
  // credentials; a 401 Digest challenge (only when the caller supplied a
  // username) reconnects once with an Authorization header built from it.
  // A second 401 -- wrong credentials -- is reported as a wsError, not
  // retried again.
  const connect = (authHeader: string | null) => {
    const options: { rejectUnauthorized: boolean; headers?: Record<string, string> } = { rejectUnauthorized: false };
    if (authHeader) {
      options.headers = { Authorization: authHeader };
    }
    const ws = new WebSocket(url, options);
    wsConnections.set(connectionId, ws);
    ws.on('unexpected-response', (req: ClientRequest, res: IncomingMessage) => {
      const wwwAuthenticate = res.headers && res.headers['www-authenticate'];
      res.resume();
      try { req.destroy(); } catch (err: any) { /* already gone */ }
      // Detach this attempt's handlers (it must not report open/close/error
      // for a connection we are discarding), keeping a no-op 'error' listener
      // so a late socket error on the dropped attempt cannot crash the host
      // as an unhandled EventEmitter 'error'.
      ws.removeAllListeners();
      ws.on('error', () => {});
      if (!authHeader && res.statusCode === 401 && wwwAuthenticate && /^digest/i.test(wwwAuthenticate) && username) {
        const retryAuth = buildDigestAuthHeader({
          method: 'GET',
          uri: parsed.pathname + parsed.search,
          username,
          password: password || '',
          challenge: parseWWWAuthenticateDigest(wwwAuthenticate),
        });
        connect(retryAuth);
        return;
      }
      clearTimeout(connectTimeoutId);
      wsConnections.delete(connectionId);
      sendMessage({ type: 'wsError', connectionId, message: 'Unexpected server response: ' + res.statusCode });
    });
    attachWsHandlers(ws);
  };

  const attachWsHandlers = (ws: DiscoveryClient) => {
    ws.on('open', () => {
      clearTimeout(connectTimeoutId);
      sendMessage({ type: 'wsOpen', connectionId });
    });
    ws.on('message', (data: Buffer) => {
      sendMessage({ type: 'wsMessage', connectionId, data: Buffer.from(data).toString('base64') });
    });
    ws.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(connectTimeoutId);
      sendMessage({ type: 'wsError', connectionId, message: String(err && err.message ? err.message : err) });
    });
    ws.on('close', (code: number, reason: Buffer) => {
      clearTimeout(connectTimeoutId);
      wsConnections.delete(connectionId);
      sendMessage({ type: 'wsClose', connectionId, code, reason: reason ? reason.toString() : '' });
    });
  };

  connect(null);
}

/** What cameras of other vendors are asked with (docs/onvif-live/). */
const loginTools = {
  authorize: (method: string, uri: string, username: string, password: string, challenge: Record<string, string>, count: number) => buildDigestAuthHeader({ method, uri, username, password, challenge, count }),
  parseChallenge: parseWWWAuthenticateDigest,
};

/** A stream as wsOpen's, but of a plain RTSP address: wsSend, wsClose and the messages are the same. */
function handleRtspOpen({ connectionId, url, username, password }: HostMessage) {
  if (!connectionId || wsConnections.has(connectionId)) return;
  let parsed: URL | null = null;
  try { parsed = new URL(url); } catch { /* told below */ }
  if (parsed === null || parsed.protocol !== 'rtsp:' || !isAllowedProxyHost(parsed.hostname)) {
    sendMessage({ type: 'wsError', connectionId, problem: 'failed', message: 'rtspOpen requires an rtsp:// address with a private, loopback or link-local IP address' });
    return;
  }
  const relay = new RtspRelay({ url, username: String(username ?? ''), password: String(password ?? '') }, loginTools, {
    onOpen: () => sendMessage({ type: 'wsOpen', connectionId }),
    onData: (data) => sendMessage({ type: 'wsMessage', connectionId, data: data.toString('base64') }),
    onEnd: (problem, detail) => {
      wsConnections.delete(connectionId);
      if (problem === null) sendMessage({ type: 'wsClose', connectionId, code: 1000, reason: '' });
      else sendMessage({ type: 'wsError', connectionId, problem, message: detail });
    },
  });
  wsConnections.set(connectionId, { send: (data) => relay.send(data), close: () => relay.close(), terminate: () => relay.close() });
}

async function handleOnvifProfiles({ requestId, url, username, password }: HostMessage) {
  try {
    const profiles = await readProfiles(url, String(username ?? ''), String(password ?? ''), {
      ...loginTools,
      post: (address, headers, body) => new Promise((resolve, reject) => {
        performHttpRequest({ method: 'POST', url: address, headers, body, isQuiet: true }, (err, res) => { if (err) reject(err); else resolve(res); });
      }),
    });
    sendMessage({ type: 'onvifProfiles', requestId, profiles });
  } catch (error: any) {
    sendMessage({ type: 'onvifProfiles', requestId, problem: error instanceof OnvifError ? error.problem : 'unsupported', message: String(error?.message ?? error) });
  }
}

function handleWsSend(message: HostMessage) {
  // `binary: false` (optional, default binary) sends a TEXT frame -- the
  // SUNAPI WebSocket DataStream speaks JSON-RPC text frames; the RTSP
  // /StreamingServer stream keeps sending binary frames exactly as before.
  const { connectionId, data, binary } = message;
  const ws = wsConnections.get(connectionId);
  if (!ws) {
    sendMessage({ type: 'wsError', connectionId, message: 'no such connection' });
    return;
  }
  try {
    ws.send(Buffer.from(data, 'base64'), { binary: binary !== false });
  } catch (err: any) {
    sendMessage({ type: 'wsError', connectionId, message: String(err && err.message ? err.message : err) });
  }
}

function handleWsClose(message: HostMessage) {
  const { connectionId } = message;
  const ws = wsConnections.get(connectionId);
  if (!ws) {
    return; // already closed / never opened — closing twice is a no-op, not an error
  }
  try {
    ws.close();
  } catch (err: any) {
    // already closed
  }
}

function stopDiscovery() {
  if (sock !== null) {
    try {
      sock.close();
    } catch (err: any) {
      // already closed
    }
    sock = null;
  }
}

function broadcast() {
  if (sock === null || config === null) {
    sendError('socket is not started');
    return;
  }
  // A fresh packet (fresh chPacketID) each call, same as
  // nodejs/udpDiscovery.js's _sendDiscovery().
  const packet = buildDiscoveryPacket();
  sock.send(packet, config.sendPort, config.broadcastAddress, (err) => {
    if (err) {
      sendError(err);
    }
  });
}

// Not relayed to the local server's clients or to AI apps: those lists are of
// devices that answer SUNAPI.
let onvif: { search(): void; stop(): void } | null = null;

function startOnvif({ address, port }: HostMessage) {
  stopOnvif();
  const found: typeof onvif = new OnvifDiscovery((device: HostMessage) => {
    if (onvif === found) sendMessage({ type: 'onvifDevice', device });
  }, address, port);
  onvif = found;
}

function stopOnvif() {
  onvif?.stop();
  onvif = null;
}

function startDiscovery(message: HostMessage) {
  stopDiscovery();

  config = {
    receivePort: message.receivePort || 7711,
    sendPort: message.sendPort || 7701,
    broadcastAddress: message.broadcastAddress || '255.255.255.255',
  };

  sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

  sock!.on('error', (err) => {
    sendError(err);
    stopDiscovery();
  });

  sock!.on('message', (data, rinfo) => {
    let response;
    try {
      response = UdpResponse.parse(data, rinfo);
    } catch (err: any) {
      sendError(err);
      return;
    }
    if (!response) {
      return; // not a scan reply — nothing to relay
    }
    const device = response.toLegacyDeviceObject();
    device.outsideSubnet = isOutsideLocalSubnets(device.chIP);
    sendMessage({ type: 'device', device });
    rememberDiscoveredDevice(device);
    sendToAllDiscoveryClients({ type: 'device', device });
    deviceListeners.forEach((listener) => listener(device));
  });

  sock!.bind(config.receivePort, () => {
    sock!.setBroadcast(true);
    sendMessage({ type: 'started', receivePort: config!.receivePort });
    broadcast();
  });
}

// --- Local WebSocket discovery server ("discoveryServerStart"/"discoveryServerStop") ---
//
// An opt-in second way to hand discovery results to other programs, running
// ALONGSIDE (never instead of) the extension's externally_connectable
// channels in background.ts. It exists for consumers externally_connectable
// cannot reach: non-Chromium browsers, desktop apps, CLI tools. Full spec:
// docs/local-ws-discovery-server/ (MRD/PRD/SRS/DESIGN/TC).
//
// The extension's service worker cannot listen on a socket at all (MV3), so
// the server lives here, in the process that already owns the UDP socket:
// every parsed reply goes to the extension over stdio AND to every WS client,
// with no round trip through the service worker.
//
// Wire protocol is the same as src/nodejs/examples/server.ts's WS /discover
// (`{type:'device', device}` with the same legacy device object), so one
// client implementation works against either server.
//
// SECURITY -- unlike externally_connectable, Chrome does not decide who may
// connect here; any web page the user visits can try. A LAN device list
// (IP/MAC/model) must not leak to them, so:
//  - bound to 127.0.0.1 only (not reachable from the LAN, no firewall prompt);
//  - Host header must name a loopback host (DNS-rebinding guard);
//  - a request WITH an Origin header (every browser sends one, and a page
//    cannot forge it) must match `allowedOrigins` exactly;
//  - a request WITHOUT one (desktop app/CLI) must carry `?token=<token>`;
//    an empty configured token rejects all of those (fail closed);
//  - clients can only read the device list and ask for a re-broadcast
//    (rate limited) -- httpRequest/wsOpen are never reachable from here.
//
// The same port also answers POST /mcp, an MCP server for AI apps (ROADMAP F37,
// mcpHttp.ts). Host and Origin are checked the same way, and the token is
// always needed there, in the `Authorization: Bearer` header.
const DISCOVERY_SERVER_HOST = '127.0.0.1';
const DISCOVERY_SERVER_PATH = '/discover';
const MCP_PATH = '/mcp';
const DISCOVERY_SERVER_DEFAULT_PORT = 47711;
const DISCOVERY_SERVER_MAX_CLIENTS = 16;
const DISCOVERY_SERVER_MAX_PAYLOAD = 4096;
const DISCOVERY_SERVER_MIN_BROADCAST_INTERVAL_MS = 2000;
const DISCOVERY_SERVER_PING_INTERVAL_MS = 30000;
const DISCOVERY_SERVER_MAX_KNOWN_DEVICES = 4096;
const LOOPBACK_HOSTNAMES = ['127.0.0.1', 'localhost', '[::1]'];

// chIP -> latest device object, replayed to every client on connect (the same
// catch-up background.ts's 'wisenet-request-known-devices' gives window.html).
const knownDiscoveredDevices = new Map<string, HostMessage>();
let discoveryServer: DiscoveryServerState | null = null; // { httpServer, wss, clients, pingTimer, allowedOrigins, token }
let lastClientBroadcastAt = 0;
const deviceListeners = new Set<(device: any) => void>(); // of mcpHttp.ts
// scripts/build.js fills in the version.
const HOST_VERSION = process.env.WISENET_HOST_VERSION ?? 'dev';

function rememberDiscoveredDevice(device: HostMessage) {
  if (!device || typeof device.chIP !== 'string') {
    return;
  }
  knownDiscoveredDevices.delete(device.chIP); // re-insert: Map keeps insertion order, newest last
  knownDiscoveredDevices.set(device.chIP, device);
  if (knownDiscoveredDevices.size > DISCOVERY_SERVER_MAX_KNOWN_DEVICES) {
    knownDiscoveredDevices.delete(knownDiscoveredDevices.keys().next().value!);
  }
}

function normalizeOrigin(origin: string) {
  return String(origin).trim().toLowerCase().replace(/\/+$/, '');
}

function tokensMatch(expected: unknown, actual: unknown) {
  if (typeof expected !== 'string' || expected === '' || typeof actual !== 'string') {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requestUrl(req: IncomingMessage): URL | null {
  try {
    return new URL(req.url || '/', 'http://' + DISCOVERY_SERVER_HOST);
  } catch (err: any) {
    return null;
  }
}

/** The part of the check that WebSocket and MCP requests share. 'no-origin': allowed
 *  by its Host, and not from a web page. */
function checkHostAndOrigin(state: DiscoveryServerState, req: IncomingMessage): 'forbidden' | 'allowed-origin' | 'no-origin' {
  const hostname = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (LOOPBACK_HOSTNAMES.indexOf(hostname) === -1) {
    return 'forbidden';
  }
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || origin === '') {
    return 'no-origin';
  }
  return state.allowedOrigins.indexOf(normalizeOrigin(origin)) === -1 ? 'forbidden' : 'allowed-origin';
}

/** Returns null when the upgrade may proceed, otherwise [status, reason]. */
function checkDiscoveryClient(state: DiscoveryServerState, req: IncomingMessage): [number, string] | null {
  const url = requestUrl(req);
  if (url === null) {
    return [400, 'Bad Request'];
  }
  if (url.pathname !== DISCOVERY_SERVER_PATH) {
    return [404, 'Not Found'];
  }
  const from = checkHostAndOrigin(state, req);
  if (from === 'forbidden') {
    return [403, 'Forbidden'];
  }
  if (from === 'no-origin' && !tokensMatch(state.token, url.searchParams.get('token'))) {
    return [401, 'Unauthorized'];
  }
  if (state.clients.size >= DISCOVERY_SERVER_MAX_CLIENTS) {
    return [503, 'Service Unavailable'];
  }
  return null;
}

/** A plain HTTP request, not a WebSocket upgrade. */
function handleLocalHttpRequest(state: DiscoveryServerState, req: IncomingMessage, res: ServerResponse) {
  const refuse = (status: number, text: string, headers = {}) => {
    res.writeHead(status, Object.assign({ 'Content-Type': 'text/plain' }, headers));
    res.end(text + '\n');
  };
  const pathname = requestUrl(req)?.pathname;
  if (pathname === DISCOVERY_SERVER_PATH) {
    refuse(426, 'WebSocket only: ws://' + DISCOVERY_SERVER_HOST + ':<port>' + DISCOVERY_SERVER_PATH);
  } else if (pathname !== MCP_PATH) {
    refuse(404, 'Not Found');
  } else if (checkHostAndOrigin(state, req) === 'forbidden') {
    refuse(403, 'Forbidden');
  } else if (!tokensMatch(state.token, /^Bearer +(\S+)$/i.exec(req.headers.authorization || '')?.[1])) {
    refuse(401, 'Unauthorized', { 'WWW-Authenticate': 'Bearer' });
  } else {
    void state.mcp.handle(req, res);
  }
}

function sendToDiscoveryClient(ws: DiscoveryClient, message: HostMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function sendToAllDiscoveryClients(message: HostMessage) {
  if (discoveryServer === null) {
    return;
  }
  discoveryServer.clients.forEach((ws) => sendToDiscoveryClient(ws, message));
}

/** Rate limited: any page or local program can ask for this, and each one is a
 *  LAN-wide UDP broadcast. */
function broadcastForClient(): BroadcastResult {
  if (sock === null || config === null) {
    return 'off';
  }
  const now = Date.now();
  if (now - lastClientBroadcastAt < DISCOVERY_SERVER_MIN_BROADCAST_INTERVAL_MS) {
    return 'limited';
  }
  lastClientBroadcastAt = now;
  broadcast();
  return 'sent';
}

function handleDiscoveryClientMessage(ws: DiscoveryClient, data: Buffer, isBinary: boolean) {
  if (isBinary) {
    return;
  }
  let request;
  try {
    request = JSON.parse(data.toString('utf8'));
  } catch (err: any) {
    sendToDiscoveryClient(ws, { type: 'error', message: 'invalid JSON' });
    return;
  }
  if (!request || request.type !== 'start-discovery') {
    sendToDiscoveryClient(ws, { type: 'error', message: 'unknown request' });
    return;
  }
  // 'limited' is dropped silently -- the previous broadcast's replies reach
  // this client anyway.
  const result = broadcastForClient();
  if (result === 'off') {
    sendToDiscoveryClient(ws, { type: 'error', message: 'discovery is not running' });
  } else if (result === 'sent') {
    sendToDiscoveryClient(ws, { type: 'sent' });
  }
}

function onDiscoveryClient(state: DiscoveryServerState, ws: DiscoveryClient) {
  state.clients.add(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data: Buffer, isBinary: boolean) => handleDiscoveryClientMessage(ws, data, isBinary));
  ws.on('close', () => state.clients.delete(ws));
  ws.on('error', () => { /* 'close' follows */ });
  knownDiscoveredDevices.forEach((device) => sendToDiscoveryClient(ws, { type: 'device', device }));
}

/** This process's discovery, for mcpHttp.ts and the watch below. */
const discoveryForWatch = {
  known: () => [...knownDiscoveredDevices.values()],
  broadcast: broadcastForClient,
  onDevice: (listener: (device: any) => void) => {
    deviceListeners.add(listener);
    return () => { deviceListeners.delete(listener); };
  },
};

// Desktop notifications of the extension (ROADMAP F39, window-ui SRS FR-12.14):
// background.ts asks for the watch and shows what it tells. With a list of its
// own, so that an AI app that asked before does not take changes away.
let changeWatch: import('../../nodejs/mcpWatch').Watch | null = null;
/** What the one watch is for. */
const watchedFor = { changes: false, outages: false };
let outageLog: OutageLog | null = null;

const outageFile = (): string => path.join(dataFolder(), 'outages.json');

function readOutages() {
  try {
    return readLog(fs.readFileSync(outageFile(), 'utf8'));
  } catch {
    return readLog(null);
  }
}

// The outage history of the extension (ROADMAP F48, SRS FR-2.31). The page asks another process of this
// program for the file, so that is written after each search.
function onWatchRound(answers: any[]) {
  if (!watchedFor.outages) return;
  if (outageLog === null || !fs.existsSync(outageFile())) outageLog = new OutageLog(readOutages()); // the page deleted it
  const devices = answers.map((answer): DeviceSummary | null => forModel(answer)).filter((device): device is DeviceSummary => device !== null)
    .map((device) => ({ key: /[1-9a-f]/i.test(String(device.mac ?? '')) ? String(device.mac).toUpperCase() : String(device.ip), name: String(device.name ?? ''), ip: String(device.ip) }));
  if (!outageLog.round(devices, Date.now())) return;
  try {
    writePrivate(outageFile(), JSON.stringify(outageLog.log));
  } catch (err: any) {
    console.error('outages.json could not be written: ' + err);
  }
}

function setWatch(purpose: 'changes' | 'outages', isOn: boolean) {
  watchedFor[purpose] = isOn;
  if (purpose === 'outages') outageLog = null;
  if (watchedFor.changes || watchedFor.outages) startChangeWatch();
  else stopChangeWatch();
}

function stopChangeWatch() {
  changeWatch?.stop();
  changeWatch = null;
}

function startChangeWatch() {
  if (changeWatch !== null) return;
  const devices = new HostDevices(discoveryForWatch);
  const store = lastDevicesFile(path.join(dataFolder(), 'last-devices-extension.json'));
  const watch: import('../../nodejs/mcpWatch').Watch = new McpWatch(() => devices.scan(), forModel, { store, onRound: (answers: any[]) => { if (changeWatch === watch) onWatchRound(answers); } });
  watch.subscribe(({ id: _id, ...change }) => { if (changeWatch === watch && watchedFor.changes) sendMessage({ type: 'deviceChange', change }); });
  changeWatch = watch;
  watch.start();
}

// Event alerts of the extension (ROADMAP F12, docs/event-alerts/).
const sessionTools = (base64: boolean) => ({
  get: (url: string, headers: Record<string, string>): Promise<Answer> => new Promise((resolve, reject) => {
    performHttpRequest({ method: 'GET', url, headers, base64, isQuiet: true }, (err, res) => { if (err) reject(err); else resolve(res); });
  }),
  decrypt: decryptAccount,
  authorize: (uri: string, account: Account, challenge: Record<string, string>, count: number) => buildDigestAuthHeader({ method: 'GET', uri, ...account, challenge, count }),
  parseChallenge: parseWWWAuthenticateDigest,
});
const eventWatch = new EventWatch({ ...sessionTools(false), tell: sendMessage });

// Messages to another program (ROADMAP F33, window-ui SRS FR-12.18): background.ts
// says what is sent, and to where with each message.
let webhook: { url: string; sender: any } | null = null;

function stopWebhook() {
  webhook?.sender.stop();
  webhook = null;
}

function sendToWebhook({ url, message, isTest }: HostMessage) {
  if (message === null || typeof message !== 'object') return;
  const onResult = (code: string) => sendMessage({ type: 'webhookResult', code });
  try {
    if (isTest === true) {
      new Webhook(url, { retryDelaysMs: [], onResult }).send(message); // the user waits for the answer
      return;
    }
    if (webhook?.url !== url) {
      stopWebhook();
      webhook = { url, sender: new Webhook(url, { onResult }) };
    }
    webhook!.sender.send(message);
  } catch {
    onResult('invalid');
  }
}

// Time-lapse (ROADMAP F55, docs/time-lapse/).
const timeLapse = new TimeLapse({ ...sessionTools(true), tell: sendMessage });

function stopDiscoveryServer(notify: boolean) {
  const state = discoveryServer;
  if (state === null) {
    return;
  }
  discoveryServer = null;
  clearInterval(state.pingTimer!);
  state.clients.forEach((ws) => {
    try { ws.close(1001, 'server stopping'); } catch (err: any) { /* already gone */ }
  });
  state.clients.clear();
  try { state.wss.close(); } catch (err: any) { /* already closed */ }
  try { state.httpServer.close(); } catch (err: any) { /* not listening */ }
  // MCP: an app with the old token must not go on over an open connection.
  state.httpServer.closeAllConnections();
  state.mcp.stop();
  if (state.written !== null) {
    try { removeLocalServer(state.written); } catch (err: any) { /* a reader finds no server there */ }
  }
  if (notify) {
    sendMessage({ type: 'discoveryServerStopped' });
  }
}

/** How an AI app starts this program (`--mcp`), for ⚙️ Settings: the extension
 *  cannot know where it is installed. `path` tells it that this host also has
 *  the MCP server over HTTP. Sent over stdio only. */
function mcpSetup() {
  const args = require('node:sea').isSea() ? ['--mcp'] : [__filename, '--mcp'];
  return { command: process.execPath, args, path: MCP_PATH };
}

function startDiscoveryServer(message: HostMessage) {
  stopDiscoveryServer(false);

  const port = Number.isInteger(message.port) && message.port >= 0 && message.port <= 65535
    ? message.port
    : DISCOVERY_SERVER_DEFAULT_PORT;
  const state: DiscoveryServerState = {
    httpServer: http.createServer((req: IncomingMessage, res: ServerResponse) => handleLocalHttpRequest(state, req, res)),
    wss: new WebSocket.Server({ noServer: true, maxPayload: DISCOVERY_SERVER_MAX_PAYLOAD }),
    clients: new Set<DiscoveryClient>(),
    pingTimer: null,
    allowedOrigins: (Array.isArray(message.allowedOrigins) ? message.allowedOrigins : [])
      .filter((origin: string) => typeof origin === 'string' && origin.trim() !== '')
      .map(normalizeOrigin),
    token: typeof message.token === 'string' ? message.token : '',
    mcp: createMcpHttp(discoveryForWatch, HOST_VERSION),
    written: null,
  };
  discoveryServer = state;

  state.httpServer.on('upgrade', (req, socket, head) => {
    const rejection = checkDiscoveryClient(state, req);
    if (rejection !== null) {
      socket.end('HTTP/1.1 ' + rejection[0] + ' ' + rejection[1] + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    state.wss.handleUpgrade(req, socket, head, (ws) => onDiscoveryClient(state, ws));
  });

  state.httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (discoveryServer === state) {
      stopDiscoveryServer(false);
    }
    // Most commonly EADDRINUSE: another browser/profile's host instance (or
    // some other program) already has the port. Not fatal -- that instance
    // sees the same LAN -- just reported so the settings UI can say so.
    sendMessage({ type: 'discoveryServerError', code: err && err.code ? err.code : '', message: String(err && err.message ? err.message : err) });
  });

  state.httpServer.listen(port, DISCOVERY_SERVER_HOST, () => {
    if (discoveryServer !== state) {
      return; // stopped/restarted while listen() was pending
    }
    state.pingTimer = setInterval(() => {
      state.clients.forEach((ws) => {
        if (!ws.isAlive) {
          ws.terminate();
          return;
        }
        ws.isAlive = false;
        try { ws.ping(); } catch (err: any) { /* closing */ }
      });
    }, DISCOVERY_SERVER_PING_INTERVAL_MS);
    state.pingTimer.unref();
    const { port: actualPort } = state.httpServer.address() as AddressInfo;
    if (state.token !== '') {
      const access = { port: actualPort, token: state.token };
      try {
        writeLocalServer(access);
        state.written = access;
      } catch (err: any) {
        // The server works without it; an MCP server then needs the token in its settings.
        console.error('The file for MCP servers could not be written: ' + err.message);
      }
    }
    sendMessage({ type: 'discoveryServerStarted', port: actualPort, mcp: { ...mcpSetup(), tokenFile: state.written !== null } });
  });
}

/** Saved device accounts: see accountVault.ts. Never logged. */
function handleAccount({ command, requestId, mac, username, password, data }: HostMessage) {
  try {
    if (command === 'accountEncrypt') {
      sendMessage({ type: 'accountEncrypted', requestId, data: encryptAccount(mac, { username, password }) });
    } else {
      sendMessage({ type: 'accountDecrypted', requestId, ...decryptAccount(mac, data) });
    }
  } catch (err: any) {
    sendMessage({ type: 'accountError', requestId, message: String(err && err.message ? err.message : err) });
  }
}

/** Results and pictures of "Check devices" for AI apps: see deviceChecks.ts and deviceSnapshots.ts. */
function handleDeviceChecks({ command, requestId, checks, snapshot, results }: HostMessage) {
  try {
    if (command === 'deviceChecksSave') saveDeviceChecks(checks);
    else if (command === 'deviceChecksClear') clearDeviceChecks();
    else if (command === 'deviceSnapshotSave') saveSnapshot(snapshot);
    else if (command === 'analysisSave') saveAnalysis(results);
    else if (command === 'analysisClear') clearAnalysis();
    else clearSnapshots();
    sendMessage({ type: 'deviceChecksDone', requestId });
  } catch (err: any) {
    sendMessage({ type: 'deviceChecksError', requestId, message: String(err && err.message ? err.message : err) });
  }
}

/** Recording: see recordingFiles.ts. */
async function handleRecording({ command, requestId, id, folder, name, data, patch, offset, more, days, gigabytes, details, isKept }: HostMessage) {
  try {
    const answer = command === 'recordingFolder' ? { folder: defaultFolder() }
      : command === 'recordingOpen' ? await openRecording(folder, name, isKept === true)
        : command === 'recordingWrite' ? { free: await writeRecording(id, data) }
          : command === 'recordingClose' ? await closeRecording(id, patch, offset, details)
            : command === 'recordingOpenFolder' ? await openRecordingFolder(folder, name, isKept === true)
              : command === 'recordingWriteFile' ? { free: await writeRecordingFile(id, name, data, more === true) }
                : command === 'recordingCloseFolder' ? await closeRecordingFolder(id, details)
                  : command === 'recordingKey' ? { publicKey: evidenceKey() }
                    : command === 'recordingList' ? await listRecordings(folder)
                      : command === 'timeLapseList' ? await lapsesIn(folder)
                    : await cleanUpRecordings(folder, days, gigabytes);
    sendMessage({ type: 'recordingDone', requestId, ...answer });
  } catch (err: any) {
    sendMessage({ type: 'recordingError', requestId, message: String(err && err.message ? err.message : err) });
  }
}

/** See agentProgram.ts. */
function handleAgent({ command, requestId, data }: HostMessage) {
  if (command === 'agentStop') {
    stopAgent();
    return;
  }
  if (command === 'agentCheck') {
    sendMessage({ type: 'agentFound', requestId, found: isAgentInstalled(), folder: agentFolder() });
    return;
  }
  try {
    if (command === 'agentSend') {
      sendToAgent(data);
      return;
    }
    startAgent({
      onPart: (part, isLast) => sendMessage({ type: 'agentMessage', data: part, more: !isLast }),
      onEnd: (reason) => sendMessage({ type: 'agentEnded', message: reason }),
    });
    sendMessage({ type: 'agentStarted', requestId });
  } catch (err: any) {
    const isMissing = err && err.code === 'ENOENT';
    if (command === 'agentSend') sendMessage({ type: 'agentEnded', message: String(err.message) });
    else sendMessage({ type: 'agentError', requestId, missing: isMissing, folder: agentFolder(), message: String(err && err.message ? err.message : err) });
  }
}

function handleMessage(message: HostMessage) {
  switch (message.command) {
    case 'start':
      startDiscovery(message);
      break;
    case 'broadcast':
      broadcast();
      onvif?.search();
      break;
    case 'stop':
      stopDiscovery();
      break;
    case 'httpRequest':
      handleHttpRequest(message);
      break;
    case 'tcpProbe':
      void handleTcpProbe(message);
      break;
    case 'onvifProfiles':
      void handleOnvifProfiles(message);
      break;
    case 'rtspOpen':
      handleRtspOpen(message);
      break;
    case 'wsOpen':
      handleWsOpen(message);
      break;
    case 'wsSend':
      handleWsSend(message);
      break;
    case 'wsClose':
      handleWsClose(message);
      break;
    case 'onvifStart':
      startOnvif(message);
      break;
    case 'onvifStop':
      stopOnvif();
      break;
    case 'changeWatchStart':
      setWatch('changes', true);
      break;
    case 'changeWatchStop':
      setWatch('changes', false);
      break;
    case 'outageWatchStart':
      setWatch('outages', true);
      break;
    case 'outageWatchStop':
      setWatch('outages', false);
      break;
    case 'outagesRead':
      sendMessage({ type: 'outages', requestId: message.requestId, log: readOutages() });
      break;
    case 'outagesClear':
      fs.rmSync(outageFile(), { force: true });
      sendMessage({ type: 'outages', requestId: message.requestId, log: readOutages() });
      break;
    case 'eventWatchSet':
      eventWatch.set(message.cameras);
      break;
    case 'webhookSend':
      sendToWebhook(message);
      break;
    case 'webhookStop':
      stopWebhook();
      break;
    case 'timeLapseSet':
      timeLapse.set(message.cameras, message);
      break;
    case 'discoveryServerStart':
      startDiscoveryServer(message);
      break;
    case 'discoveryServerStop':
      stopDiscoveryServer(true);
      break;
    case 'deviceChecksSave':
    case 'deviceChecksClear':
    case 'analysisSave':
    case 'analysisClear':
    case 'deviceSnapshotSave':
    case 'deviceSnapshotsClear':
      handleDeviceChecks(message);
      break;
    case 'recordingFolder':
    case 'recordingOpen':
    case 'recordingWrite':
    case 'recordingClose':
    case 'recordingOpenFolder':
    case 'recordingWriteFile':
    case 'recordingCloseFolder':
    case 'recordingCleanUp':
    case 'recordingKey':
    case 'recordingList':
    case 'timeLapseList':
      void handleRecording(message);
      break;
    case 'agentCheck':
    case 'agentStart':
    case 'agentSend':
    case 'agentStop':
      handleAgent(message);
      break;
    case 'accountEncrypt':
    case 'accountDecrypt':
      handleAccount(message);
      break;
    default:
      sendError('unknown command: ' + message.command);
      break;
  }
}

function runNativeMessaging() {
  let inputBuffer = Buffer.alloc(0);

  readSnapshots(); // deletes the ones that are older than a day

  process.stdin.on('data', (chunk) => {
    inputBuffer = Buffer.concat([inputBuffer, chunk]);
    while (inputBuffer.length >= 4) {
      const length = inputBuffer.readUInt32LE(0);
      if (inputBuffer.length < 4 + length) {
        break;
      }
      const body = inputBuffer.slice(4, 4 + length).toString('utf8');
      inputBuffer = inputBuffer.slice(4 + length);
      try {
        handleMessage(JSON.parse(body));
      } catch (err: any) {
        sendError(err);
      }
    }
  });

  // Chrome closes stdin when the extension disconnects the port.
  process.stdin.on('end', () => {
    stopDiscovery();
    stopDiscoveryServer(false);
    eventWatch.stop();
    timeLapse.stop();
    stopAgent();
    wsConnections.forEach((ws) => {
      try { ws.terminate(); } catch (err: any) { /* already gone */ }
    });
    wsConnections.clear();
    process.exit(0);
  });
}

// `--mcp`: started by an AI app instead of the browser (ROADMAP F37). None of
// the commands above can be reached then.
if (process.argv.includes('--mcp')) {
  require('../../nodejs/mcpServer').runMcpServer(HOST_VERSION);
} else {
  runNativeMessaging();
}
