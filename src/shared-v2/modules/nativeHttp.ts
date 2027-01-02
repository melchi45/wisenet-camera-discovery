// HTTP requests, port tests and saved accounts of devices through the native host's
// `httpRequest`, `tcpProbe` and `account…` commands, for the "Check devices" dialog (SRS
// FR-2.15, FR-2.16) and savedAccounts.ts. Extension only.
//
// Not NativeSunapiClient: that one is bound to one device, shares its host process
// with the page's other cameras (sharedNativeHost.ts), so that its close() could not
// end the requests in progress, and logs every answer -- a storage answer has the
// account of a network storage in it. Nothing is logged here.

import type { Log } from '../../nodejs/outageLog';
import type { RecordedFile } from './recording/recordedFiles';
import type { HttpAnswer } from './deviceCheck';
import type { OnvifProfile } from '../../chrome-extension/native-host/onvifMedia';
import { OldHostError, type PortAnswer } from './networkTest';

/** As the native host tells it (timeLapse.ts). `days`: with pictures, in order. */
export interface Lapse { id: string; mac: string; channel: number; folder: string; days: { day: string; count: number }[] }

declare var chrome: any;
declare var socket: any;

interface Pending {
  /** Base64 text that came before the answer itself. */
  parts: string[];
  receive(message: any): void;
  reject(error: Error): void;
}

let counter = 0;

export class NativeHttp {
  private port: any = null;
  private pending = new Map<string, Pending>();

  /** GET with Digest; the host answers the challenge, once. */
  get(url: string, username: string, password: string, accept: string | null = 'application/json'): Promise<HttpAnswer> {
    return this.send(
      { command: 'httpRequest', method: 'GET', url, headers: accept === null ? {} : { Accept: accept }, username, password },
      'httpResponse', (message) => ({ status: Number(message.status), body: String(message.body ?? '') }),
    );
  }

  /** Without an account, so that the host answers no login challenge (SRS FR-2.20). */
  ask(url: string): Promise<{ status: number; headers: Record<string, unknown> }> {
    return this.send({ command: 'httpRequest', method: 'GET', url }, 'httpResponse', (message) => ({ status: Number(message.status), headers: message.headers ?? {} }));
  }

  /** Like get(), with the body in base64. */
  getBinary(url: string, username: string, password: string): Promise<HttpAnswer> {
    return this.send({ command: 'httpRequest', method: 'GET', url, username, password, responseType: 'base64' }, 'httpResponse', (message, parts) => {
      // An older host sends the picture as broken UTF-8 text.
      if (message.bodyEncoding !== 'base64') throw new OldHostError('no base64 body');
      return { status: Number(message.status), body: parts.join('') + String(message.body ?? '') };
    });
  }

  /** The streams of an ONVIF camera (docs/onvif-live/). */
  onvifProfiles(url: string, username: string, password: string): Promise<{ profiles: OnvifProfile[] } | { problem: string; detail: string }> {
    return this.send({ command: 'onvifProfiles', url, username, password }, 'onvifProfiles', ({ profiles, problem, message }) => (
      Array.isArray(profiles) ? { profiles } : { problem: String(problem), detail: String(message ?? '') }));
  }

  /** Whether the TCP ports accept a connection. */
  probe(host: string, ports: number[]): Promise<PortAnswer[]> {
    return this.send({ command: 'tcpProbe', host, ports }, 'tcpProbeResult', (message) => (Array.isArray(message.ports) ? message.ports : []));
  }

  /** Saved accounts (docs/saved-accounts/): the key stays in the host. */
  encryptAccount(mac: string, { username, password }: { username: string; password: string }): Promise<string> {
    return this.send({ command: 'accountEncrypt', mac, username, password }, 'accountEncrypted', (message) => String(message.data));
  }

  decryptAccount(mac: string, data: string): Promise<{ username: string; password: string }> {
    return this.send({ command: 'accountDecrypt', mac, data }, 'accountDecrypted', (message) => (
      { username: String(message.username), password: String(message.password) }));
  }

  /** For AI apps (docs/mcp-server.md MCP-3). */
  saveChecks(checks: object[]): Promise<void> {
    return this.send({ command: 'deviceChecksSave', checks }, 'deviceChecksDone', () => {});
  }

  clearChecks(): Promise<void> {
    return this.send({ command: 'deviceChecksClear' }, 'deviceChecksDone', () => {});
  }

  /** For AI apps (docs/mcp-server.md MCP-7). */
  saveSnapshot(snapshot: object): Promise<void> {
    return this.send({ command: 'deviceSnapshotSave', snapshot }, 'deviceChecksDone', () => {});
  }

  clearSnapshots(): Promise<void> {
    return this.send({ command: 'deviceSnapshotsClear' }, 'deviceChecksDone', () => {});
  }

  /** Results of the video analysis, for the MCP server (docs/mcp-server.md). */
  saveAnalysis(results: object): Promise<void> {
    return this.send({ command: 'analysisSave', results }, 'deviceChecksDone', () => {});
  }

  clearAnalysis(): Promise<void> {
    return this.send({ command: 'analysisClear' }, 'deviceChecksDone', () => {});
  }

  /** Recording (docs/recording/). The folder that the host offers. */
  recordingFolder(): Promise<string> {
    return this.send({ command: 'recordingFolder' }, 'recordingDone', (message) => String(message.folder));
  }

  /** `isKept`: never deleted as an old recording. */
  openRecording(folder: string, name: string, isKept: boolean): Promise<{ id: string; name: string }> {
    return this.send({ command: 'recordingOpen', folder, name, isKept }, 'recordingDone', (message) => ({ id: String(message.id), name: String(message.name) }));
  }

  /** Base64. Returns the free bytes of the disk. */
  writeRecording(id: string, data: string): Promise<number> {
    return this.send({ command: 'recordingWrite', id, data }, 'recordingDone', (message) => Number(message.free));
  }

  /** For MPEG-DASH. The folder in it is a new one. */
  openRecordingFolder(folder: string, name: string, isKept: boolean): Promise<{ id: string; name: string }> {
    return this.send({ command: 'recordingOpenFolder', folder, name, isKept }, 'recordingDone', (message) => ({ id: String(message.id), name: String(message.name) }));
  }

  /** `more`: the next call goes on with the same file. */
  writeRecordingFile(id: string, name: string, data: string, more: boolean): Promise<number> {
    return this.send({ command: 'recordingWriteFile', id, name, data, more }, 'recordingDone', (message) => Number(message.free));
  }

  closeRecordingFolder(id: string, details: object | null): Promise<string | null> {
    return this.send({ command: 'recordingCloseFolder', id, details }, 'recordingDone', ({ evidenceError }) => evidenceError ?? null);
  }

  /** The public key with which the host signs evidence files. */
  evidenceKey(): Promise<string> {
    return this.send({ command: 'recordingKey' }, 'recordingDone', ({ publicKey }) => String(publicKey));
  }

  /** The recordings in `folder` ('' for none) and all that this program made. Their files are below `url` until close(). */
  async recordings(folder: string): Promise<{ url: string; recordings: RecordedFile[] }> {
    const url = await this.send({ command: 'recordingList', folder }, 'recordingDone', (message) => String(message.url));
    return { url, recordings: await (await fetch(`${url}list`)).json() };
  }

  /** Time-lapses in `folder` (docs/time-lapse/); below `url`, until close(), `<id>/<day>` has the names of the pictures, `<id>/<day>/<name>` one of them. */
  timeLapses(folder: string): Promise<{ url: string; lapses: Lapse[] }> {
    return this.send({ command: 'timeLapseList', folder }, 'recordingDone', ({ url, lapses }) => ({ url: String(url), lapses }));
  }

  /** Deletes old recordings that the host made in `folder`. 0: no such limit. */
  cleanUpRecordings(folder: string, days: number, gigabytes: number): Promise<{ deleted: number; bytes: number }> {
    return this.send({ command: 'recordingCleanUp', folder, days, gigabytes }, 'recordingDone', (message) => ({ deleted: Number(message.deleted), bytes: Number(message.bytes) }));
  }

  /** `details`: for an evidence file. Returns why there is none, null when all is well. */
  closeRecording(id: string, patch: string, offset: number, details: object | null): Promise<string | null> {
    return this.send({ command: 'recordingClose', id, patch, offset, details }, 'recordingDone', ({ evidenceError }) => evidenceError ?? null);
  }

  /** The outage history of the host (SRS FR-2.31), or what is left after it was deleted. */
  outages(isClearing: boolean): Promise<Log> {
    return this.send({ command: isClearing ? 'outagesClear' : 'outagesRead' }, 'outages', ({ log }) => log);
  }

  /** Whether nn_mcp is on this PC (modules/agent/), and the folder where it belongs. */
  findAgent(): Promise<{ found: boolean; folder: string }> {
    return this.send({ command: 'agentCheck' }, 'agentFound', ({ found, folder }) => ({ found: found === true, folder: String(folder) }));
  }

  private send<T>(command: object, answerType: string, read: (message: any, parts: string[]) => T): Promise<T> {
    return new Promise((resolve, reject) => {
      const requestId = `deviceCheck-${++counter}`;
      const parts: string[] = [];
      this.pending.set(requestId, {
        parts,
        receive: (message) => {
          if (message.type !== answerType) {
            reject(new Error(String(message.message ?? '')));
            return;
          }
          try {
            resolve(read(message, parts));
          } catch (error) {
            reject(error);
          }
        },
        reject,
      });
      try {
        this.connect().postMessage({ ...command, requestId });
      } catch (error) {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    this.port?.disconnect();
    this.port = null;
    this.rejectAll(new Error('closed'));
  }

  private connect(): any {
    if (this.port !== null) return this.port;
    const port = chrome.runtime.connectNative(socket.HOST_NAME);
    port.onMessage.addListener((message: any) => {
      // Without a requestId, so it can't be told whose it is.
      if (message?.type === 'error' && /^unknown command/.test(String(message.message))) {
        this.rejectAll(new OldHostError(String(message.message)));
        return;
      }
      const pending = this.pending.get(message?.requestId);
      if (pending === undefined) return;
      if (message.type === 'httpResponsePart') {
        pending.parts.push(String(message.data));
        return;
      }
      this.pending.delete(message.requestId);
      pending.receive(message);
    });
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? 'native host disconnected';
      if (this.port === port) this.port = null;
      this.rejectAll(new Error(reason));
    });
    this.port = port;
    return port;
  }

  private rejectAll(error: Error): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    all.forEach((pending) => pending.reject(error));
  }
}
