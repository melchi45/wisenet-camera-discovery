'use strict';

import type { IncomingMessage, ServerResponse } from 'http';
import type { WisenetDevice } from '../../nodejs/types/udpDiscovery';
import type { FoundDevices, FoundProblems } from '../../nodejs/mcpDevices';

// MCP over HTTP (ROADMAP F37, MCP-1): POST /mcp on the local discovery server,
// for AI apps that take an address instead of a program. The tools and the
// protocol are those of ../../nodejs/mcpServer.ts; this file has only the
// "Streamable HTTP" transport of MCP 2026-07-28 and, without sessions, of
// 2025-03-26 to 2025-11-25. wisenet-udp-host.ts has checked Host, Origin and
// token before handle() is called.

const { createMcpHandler, LEGACY, MODERN } = require('../../nodejs/mcpServer');
const { McpWatch } = require('../../nodejs/mcpWatch');
const { lastDevicesFile } = require('../../nodejs/lastDevices');
const { forModel, newestOnly, problemsIn, untilSent } = require('../../nodejs/mcpDevices');

const META = 'io.modelcontextprotocol/';
const MAX_BODY = 65536;
/** An event subscription is a request that stays open. */
const MAX_OPEN = 32;
const ROUND_MS = 5000;

/** 'limited': another broadcast was sent just before. 'off': discovery is not running. */
export type BroadcastResult = 'sent' | 'limited' | 'off';

/** The discovery of the process that serves this. */
export type HostDiscovery = {
  known(): WisenetDevice[];
  broadcast(): BroadcastResult;
  /** Every answer from now on; returns the function that ends it. */
  onDevice(listener: (device: WisenetDevice) => void): () => void;
};

/** What McpDevices is for the stdio server. That one would open a second socket
 *  on UDP port 7711, or connect to its own process. */
class HostDevices {
  private running: Promise<{ result: BroadcastResult; answers: WisenetDevice[] }> | null = null;

  constructor(private readonly discovery: HostDiscovery, private readonly roundMs = ROUND_MS, private readonly retryPauseMs?: number) {}

  async list(): Promise<FoundDevices> {
    return this.discovery.known().length > 0 ? this.found() : this.discover();
  }

  async discover(): Promise<FoundDevices> {
    // Also after 'limited': the answers to the broadcast just before still come in.
    const { result, answers } = await this.round();
    if (result === 'off') throw new Error('Discovery is not running in the browser extension.');
    return this.found(answers);
  }

  async problems(): Promise<FoundProblems> {
    return problemsIn(await this.scan());
  }

  /** Only the answers to a new broadcast. */
  scan(): Promise<WisenetDevice[]> {
    return untilSent(async () => {
      const { result, answers } = await this.round();
      if (result === 'off') throw new Error('discovery is not running in the browser extension');
      return result === 'sent' ? answers : null;
    }, this.retryPauseMs);
  }

  /** The host keeps one device per IP address, `answers` have both of a conflict. */
  private found(answers: WisenetDevice[] = []): FoundDevices {
    return { source: 'browser extension', devices: newestOnly([...this.discovery.known(), ...answers]).map(forModel).filter((device: unknown) => device !== null) };
  }

  /** Requests at the same time share one. */
  private round(): Promise<{ result: BroadcastResult; answers: WisenetDevice[] }> {
    this.running ??= this.search().finally(() => { this.running = null; });
    return this.running;
  }

  private async search(): Promise<{ result: BroadcastResult; answers: WisenetDevice[] }> {
    const answers: WisenetDevice[] = [];
    const end = this.discovery.onDevice((device) => answers.push(device));
    const result = this.discovery.broadcast();
    if (result !== 'off') await new Promise((resolve) => { setTimeout(resolve, this.roundMs); });
    end();
    return { result, answers };
  }
}

/** null: larger than MAX_BODY. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  // The connection has to stay for the answer.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parse(body: string): any {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
}

/** A name that is no plain ASCII comes in Base64. */
function decoded(value: string | undefined): string | undefined {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value ?? '');
  return encoded === null ? value : Buffer.from(encoded[1], 'base64').toString('utf8');
}

/** The headers have to repeat what the body says (MCP 2026-07-28, "Server
 *  Validation"). Earlier versions have only the version header. */
function headerError(req: IncomingMessage, message: any): object | null {
  const version = header(req, 'mcp-protocol-version');
  const inBody = message.params?._meta?.[META + 'protocolVersion'];
  const mismatch = (name: string) => ({ code: -32020, message: `Header mismatch: ${name} is missing or not the value in the body` });
  if (inBody === undefined && version !== MODERN && message.method !== 'server/discover') {
    return version === undefined || LEGACY.includes(version)
      ? null
      : { code: -32022, message: 'Unsupported protocol version', data: { supported: [MODERN], requested: version } };
  }
  if (version === undefined || version !== inBody) return mismatch('MCP-Protocol-Version');
  if (header(req, 'mcp-method') !== message.method) return mismatch('Mcp-Method');
  if (message.method === 'tools/call' && decoded(header(req, 'mcp-name')) !== message.params.name) return mismatch('Mcp-Name');
  return null;
}

function statusOf(reply: any, message: any): number {
  const code = reply.error?.code;
  if (code === -32700 || code === -32600 || code === -32022) return 400;
  const meta = message?.params?._meta;
  if (meta?.[META + 'protocolVersion'] === undefined) return 200; // an earlier version
  if (code === -32601) return 404;
  return code === -32602 && typeof meta[META + 'clientCapabilities'] !== 'object' ? 400 : 200;
}

function plain(res: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain', ...headers });
  res.end(text + '\n');
}

/** `stop` ends the watching of changes; open answers end with their connections. */
export type McpHttp = { handle(req: IncomingMessage, res: ServerResponse): Promise<void>; stop(): void };

function createMcpHttp(discovery: HostDiscovery, version: string, roundMs = ROUND_MS): McpHttp {
  const devices = new HostDevices(discovery, roundMs);
  const watch = new McpWatch(() => devices.scan(), forModel, { store: lastDevicesFile() }); // one for all apps
  let open = 0;

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    if (body === null) {
      plain(res, 413, 'Too large', { Connection: 'close' });
      return;
    }
    const message = parse(body);
    const json = (status: number, reply: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(reply));
    };
    if (message === undefined) {
      json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const id = message?.id;
    if (id !== undefined && typeof message.method === 'string') {
      const error = headerError(req, message);
      if (error !== null) {
        json(400, { jsonrpc: '2.0', id, error });
        return;
      }
    }

    // One handler per request: the ids of two apps can be the same.
    const handle = createMcpHandler(devices, watch, version, (reply: any) => {
      if (res.destroyed) return;
      if ('id' in reply) {
        json(statusOf(reply, message), reply);
        return;
      }
      // A notification: this is a subscription, which has no end of its own.
      if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write(`data: ${JSON.stringify(reply)}\n\n`);
    });
    await handle(body);
    if (res.headersSent) {
      if (res.writableEnded) return;
      const cancel = () => { void handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } })); };
      if (res.destroyed) cancel();
      else res.once('close', cancel);
    } else if (!res.destroyed) {
      res.writeHead(202);
      res.end();
    }
  }

  return {
    async handle(req, res) {
      if (req.method !== 'POST') {
        // No stream to listen on and no session to end.
        plain(res, 405, 'POST only', { Allow: 'POST' });
      } else if (!/^application\/json\s*(;|$)/i.test(header(req, 'content-type') ?? '')) {
        plain(res, 415, 'Content-Type must be application/json');
      } else if (open >= MAX_OPEN) {
        plain(res, 503, 'Too many open requests');
      } else {
        open += 1;
        res.once('close', () => { open -= 1; });
        try {
          await answer(req, res);
        } catch {
          res.destroy(); // the app closed the connection while it was sending
        }
      }
    },
    stop: () => watch.stop(),
  };
}

module.exports = { createMcpHttp, HostDevices };
