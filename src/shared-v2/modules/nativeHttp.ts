// HTTP requests to devices through the native host's `httpRequest` command,
// for the batch device check (SRS FR-2.15). Extension only.
//
// Not NativeSunapiClient: that one is bound to one device, starts one host
// process per client, and logs every answer -- a storage answer has the
// account of a network storage in it. Nothing is logged here.

import type { HttpAnswer } from './deviceCheck';

declare var chrome: any;
declare var socket: any;

interface Pending {
  resolve(answer: HttpAnswer): void;
  reject(error: Error): void;
}

let counter = 0;

export class NativeHttp {
  private port: any = null;
  private pending = new Map<string, Pending>();

  /** GET with Digest; the host answers the challenge, once. */
  get(url: string, username: string, password: string): Promise<HttpAnswer> {
    return new Promise((resolve, reject) => {
      const requestId = `deviceCheck-${++counter}`;
      this.pending.set(requestId, { resolve, reject });
      try {
        this.connect().postMessage({
          command: 'httpRequest', requestId, method: 'GET', url, headers: { Accept: 'application/json' }, username, password,
        });
      } catch (error) {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    this.port?.disconnect();
    this.port = null;
    this.rejectAll('closed');
  }

  private connect(): any {
    if (this.port !== null) return this.port;
    const port = chrome.runtime.connectNative(socket.HOST_NAME);
    port.onMessage.addListener((message: any) => {
      const pending = this.pending.get(message?.requestId);
      if (pending === undefined) return;
      this.pending.delete(message.requestId);
      if (message.type === 'httpResponse') pending.resolve({ status: Number(message.status), body: String(message.body ?? '') });
      else pending.reject(new Error(String(message.message ?? '')));
    });
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? 'native host disconnected';
      if (this.port === port) this.port = null;
      this.rejectAll(reason);
    });
    this.port = port;
    return port;
  }

  private rejectAll(reason: string): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    all.forEach((pending) => pending.reject(new Error(reason)));
  }
}
