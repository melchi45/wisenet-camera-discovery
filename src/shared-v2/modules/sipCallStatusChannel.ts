// SIP call status over the SUNAPI WebSocket DataStream -- SRS FR-8.15.
//
// The DOM-free core of sipCallStatusSocket.ts: every side effect (opening the
// socket, stopping/starting SunapiManager's action=check polling, rendering a
// status, logging, timers) is injected, so this file has no imports and is
// unit-tested directly in Node (tests/unit/sip-call-status-channel.test.js,
// part of `npm run test:unit`). sipCallStatusSocket.ts wires the real
// dependencies.
//
// Protocol (hanwhavision/wisenet_product PR #939, verified live on TID-A800
// 192.168.44.32 and TID-A801 192.168.44.33):
//
//   ws(s)://<device>/ws/datastream, Digest auth on the upgrade request,
//   JSON-RPC 2.0 text frames:
//   -> {"jsonrpc":"2.0","method":"get_sip_call_status","params":{"req_type":"start"},"id":1}
//   <- {"jsonrpc":"2.0","id":1,"result":{"subscription_id":S}}
//   <- {"jsonrpc":"2.0","method":"get_sip_call_status",
//       "params":{"subscription_id":S,"data":{"CallState":..,"TestCallState":..,"CallStateCode":..}}}
//      (once right away, then every 1s until stop)
//   -> {"jsonrpc":"2.0","method":"get_sip_call_status","params":{"req_type":"stop","subscription_id":S},"id":2}
//
// Rules (SRS FR-8.15):
//  - SIP-capable models only: nothing is opened unless isSipSupported() --
//    `attributes.cgi`'s `Network/Support/SIP` as SunapiManager.detectSipSupport()
//    read it -- is true at start(). The same flag gates action=check polling
//    itself (SunapiManager only starts it when supported), so a non-SIP model
//    gets neither.
//  - Polling stays the default; it is stopped only once subscription_id
//    arrives. Any failure before that leaves it running untouched; a failure
//    after it restarts polling (if the model is still SIP-capable).
//  - stop() (connection teardown) never restarts polling.

export interface WebSocketLikeForSip {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: { code: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface SipPollingControl {
  stop(): void;
  start(): void;
}

export interface SipCallStatusChannelDeps {
  /** Opens the DataStream socket (the native host, in the extension). */
  openSocket(url: string, auth: { username: string; password: string }): WebSocketLikeForSip;
  /** null = the polling can't be paused/resumed -> the channel never opens. */
  polling: SipPollingControl | null;
  /** attributes.cgi Network/Support/SIP for the connected model. */
  isSipSupported(): boolean;
  /** Called on every CHANGE of (CallState, TestCallState). */
  onStatus(callState: string, testCallState: string, data: Record<string, unknown>): void;
  log?(message: string, detail?: unknown): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

export interface SipDataStreamTarget {
  host: string;
  port?: string | number;
  secure: boolean;
}

export const SIP_DATASTREAM_PATH = '/ws/datastream';
export const SIP_STATUS_METHOD = 'get_sip_call_status';
export const SIP_START_REQUEST_ID = 1;
export const SIP_STOP_REQUEST_ID = 2;
export const SIP_SUBSCRIBE_TIMEOUT_MS = 5000;

/** `ws://host[:port]/ws/datastream` or `wss://...`; the port is omitted when
 *  it is the scheme's default (80/443) or empty. null without a host. */
export function buildSipDataStreamUrl(target: SipDataStreamTarget): string | null {
  if (!target.host) {
    return null;
  }
  const port = target.port === undefined || target.port === null ? '' : String(target.port);
  const defaultPort = target.secure ? '443' : '80';
  const hostPort = port !== '' && port !== defaultPort ? target.host + ':' + port : target.host;
  return (target.secure ? 'wss://' : 'ws://') + hostPort + SIP_DATASTREAM_PATH;
}

function decodeFrame(data: unknown): string {
  if (typeof data === 'string') {
    return data;
  }
  return new TextDecoder().decode(data as ArrayBuffer);
}

export type SipChannelPhase = 'idle' | 'connecting' | 'subscribed';

export class SipCallStatusChannel {
  private ws: WebSocketLikeForSip | null = null;
  private subscriptionId: number | null = null;
  private pollingStopped = false;
  private subscribeTimer: unknown = null;
  private lastCallState: string | null = null;
  private lastTestCallState: string | null = null;
  // Bumped on every start()/stop()/failure so a late event from a socket
  // this channel already let go of is ignored.
  private generation = 0;

  constructor(private readonly deps: SipCallStatusChannelDeps) {}

  get phase(): SipChannelPhase {
    if (this.ws === null) {
      return 'idle';
    }
    return this.subscriptionId === null ? 'connecting' : 'subscribed';
  }

  /** Returns true if a socket was opened. Any previous session is stopped first. */
  start(url: string | null, auth: { username: string; password: string }): boolean {
    this.stop();
    if (url === null || this.deps.polling === null || !this.deps.isSipSupported()) {
      return false;
    }
    const generation = ++this.generation;
    let ws: WebSocketLikeForSip;
    try {
      ws = this.deps.openSocket(url, auth);
    } catch (error: any) {
      this.log('could not open ' + url, error && error.message ? error.message : error);
      return false;
    }
    this.ws = ws;
    this.log('opening ' + url);
    ws.onopen = () => {
      if (generation !== this.generation) {
        return;
      }
      ws.send(JSON.stringify({ jsonrpc: '2.0', method: SIP_STATUS_METHOD, params: { req_type: 'start' }, id: SIP_START_REQUEST_ID }));
      this.subscribeTimer = this.setTimer(() => {
        if (generation === this.generation && this.subscriptionId === null) {
          this.fail('no start response within ' + SIP_SUBSCRIBE_TIMEOUT_MS + 'ms');
        }
      }, SIP_SUBSCRIBE_TIMEOUT_MS);
    };
    ws.onmessage = (ev) => {
      if (generation === this.generation) {
        this.onMessage(decodeFrame(ev.data));
      }
    };
    ws.onerror = (ev) => {
      if (generation === this.generation) {
        this.fail('socket error: ' + (ev && ev.reason ? ev.reason : 'unknown'));
      }
    };
    ws.onclose = (ev) => {
      if (generation === this.generation) {
        this.fail('socket closed: ' + (ev ? ev.code + ' ' + (ev.reason || '') : ''));
      }
    };
    return true;
  }

  /** Connection teardown: unsubscribe + close. Never restarts polling. */
  stop(): void {
    const ws = this.ws;
    this.generation++;
    this.clearTimer();
    if (ws === null) {
      return;
    }
    try {
      if (this.subscriptionId !== null) {
        ws.send(JSON.stringify({ jsonrpc: '2.0', method: SIP_STATUS_METHOD, params: { req_type: 'stop', subscription_id: this.subscriptionId }, id: SIP_STOP_REQUEST_ID }));
      }
    } catch (error) {
      // socket already gone -- the device drops the subscription with it.
    }
    this.closeSocket(ws);
    this.reset();
    this.log('stopped');
  }

  private onMessage(raw: string): void {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch (error) {
      this.log('ignoring non-JSON frame', raw.slice(0, 200));
      return;
    }

    if (message && message.id === SIP_START_REQUEST_ID) {
      this.clearTimer();
      if (message.error || !message.result || typeof message.result.subscription_id !== 'number') {
        // e.g. -32601 Method not found on firmware without PR #939's method.
        this.fail('start rejected: ' + JSON.stringify(message.error ?? message.result));
        return;
      }
      if (!this.deps.isSipSupported()) {
        // SIP support went away (reconnect to a non-SIP model) before the
        // answer arrived -- don't take over anything.
        this.fail('model no longer reports Network/Support/SIP');
        return;
      }
      this.subscriptionId = message.result.subscription_id;
      this.deps.polling!.stop();
      this.pollingStopped = true;
      this.log('subscribed', { subscriptionId: this.subscriptionId });
      return;
    }

    if (message && message.method === SIP_STATUS_METHOD && message.params && message.params.data) {
      const data = message.params.data;
      if (typeof data.CallState !== 'string' || typeof data.TestCallState !== 'string') {
        return;
      }
      // Same "only on change" contract as SunapiManager's poll -> sipstatechange.
      if (data.CallState === this.lastCallState && data.TestCallState === this.lastTestCallState) {
        return;
      }
      this.lastCallState = data.CallState;
      this.lastTestCallState = data.TestCallState;
      this.deps.onStatus(data.CallState, data.TestCallState, data);
    }
  }

  private fail(reason: string): void {
    const ws = this.ws;
    const restartPolling = this.pollingStopped;
    this.generation++;
    this.clearTimer();
    this.reset();
    this.log('falling back to action=check polling: ' + reason);
    if (restartPolling && this.deps.polling !== null && this.deps.isSipSupported()) {
      this.deps.polling.start();
    }
    if (ws !== null) {
      this.closeSocket(ws);
    }
  }

  private reset(): void {
    this.ws = null;
    this.subscriptionId = null;
    this.pollingStopped = false;
    this.lastCallState = null;
    this.lastTestCallState = null;
  }

  private closeSocket(ws: WebSocketLikeForSip): void {
    try {
      ws.close();
    } catch (error) {
      // already closed
    }
  }

  private setTimer(fn: () => void, ms: number): unknown {
    return (this.deps.setTimeout ?? ((f: () => void, t: number) => setTimeout(f, t)))(fn, ms);
  }

  private clearTimer(): void {
    if (this.subscribeTimer !== null) {
      (this.deps.clearTimeout ?? ((h: unknown) => clearTimeout(h as any)))(this.subscribeTimer);
      this.subscribeTimer = null;
    }
  }

  private log(message: string, detail?: unknown): void {
    if (this.deps.log) {
      this.deps.log(message, detail);
    }
  }
}
