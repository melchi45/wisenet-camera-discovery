// FR-1.7 (src/shared-v2/-only, GitHub Pages build): device list from the
// native host's local WebSocket discovery server, for the static demo.
//
// FR-1.6 gets the list from the installed extension over
// chrome.runtime.connect. That needs a Chromium browser with the extension
// listing this origin. This module is the other way in: the native host's
// opt-in ws://127.0.0.1:<port>/discover (docs/local-ws-discovery-server/),
// which any browser can open. extensionBridge.ts decides which one is used
// (`?transport=` and the fallback rule live there).
//
// The server sends the raw legacy device object (`{type:'device', device}`,
// the same shape the nodejs example server sends). The table and #result want
// the 7-field summary socket.ts's displayResult() builds, which is what FR-1.6
// receives from the extension -- toDiscoveryResult() below builds the same one.
//
// No token: a browser always sends Origin, and https://melchi45.github.io is in
// the server's default allowlist. A refused upgrade (403) surfaces only as a
// WebSocket error with no detail, so it is reported as "unavailable".

export const DEFAULT_LOCAL_WS_PORT = 47711;

/** Same mapping as socket.ts's displayResult(): legacy device -> table row source. */
export function toDiscoveryResult(data: any): any {
  const hasHttpType = typeof data.httpType !== 'undefined';
  let protocol: string;
  if (hasHttpType) {
    protocol = data.httpType === 0 ? 'http' : 'https';
  } else {
    try {
      protocol = new URL(data.url).protocol.split(':')[0];
    } catch (error) {
      protocol = '';
    }
  }
  return {
    DeviceName: data.chDeviceName,
    IPAddress: data.chIP,
    MACAddress: data.chMac,
    Port: hasHttpType ? (data.httpType === 0 ? data.nHttpPort : data.nHttpsPort) : data.nPort,
    URL: data.DDNSURL,
    Model: data.modelType,
    Protocol: protocol,
    ...(data.outsideSubnet === true ? { OutsideSubnet: true } : {}),
  };
}

/** `?wsport=` if it is a valid TCP port, else 47711. */
export function localWsPortFromQuery(search: string): number {
  const value = Number(new URLSearchParams(search).get('wsport'));
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : DEFAULT_LOCAL_WS_PORT;
}

export interface LocalWsBridgeCallbacks {
  /** Socket open: the server accepted this origin. */
  onOpen(): void;
  /** One device, already in the 7-field summary shape. */
  onDevice(result: any): void;
  /** Closed. `wasOpen` false means it never connected (no server, or refused). */
  onClose(wasOpen: boolean): void;
}

let socket: WebSocket | null = null;

export function isLocalWsBridgeOpen(): boolean {
  return socket !== null && socket.readyState === WebSocket.OPEN;
}

/** Opens ws://127.0.0.1:<port>/discover unless already open/opening. With
 *  `requestDiscovery`, asks for a re-broadcast once open (or now, if open). */
export function startLocalWsBridge(port: number, requestDiscovery: boolean, callbacks: LocalWsBridgeCallbacks): void {
  if (socket !== null) {
    if (requestDiscovery && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'start-discovery' }));
    }
    return;
  }
  let opened: WebSocket;
  try {
    opened = new WebSocket(`ws://127.0.0.1:${port}/discover`);
  } catch (error) {
    callbacks.onClose(false);
    return;
  }
  socket = opened;
  let wasOpen = false;
  opened.onopen = () => {
    wasOpen = true;
    callbacks.onOpen();
    if (requestDiscovery) {
      opened.send(JSON.stringify({ type: 'start-discovery' }));
    }
  };
  opened.onmessage = (event: MessageEvent) => {
    let message: any;
    try {
      message = JSON.parse(String(event.data));
    } catch (error) {
      return;
    }
    if (message && message.type === 'device' && message.device) {
      callbacks.onDevice(toDiscoveryResult(message.device));
    }
  };
  opened.onclose = () => {
    if (socket === opened) {
      socket = null;
    }
    callbacks.onClose(wasOpen);
  };
  // onerror is always followed by onclose; nothing to do here.
  opened.onerror = () => {};
}

/** Closes the socket (Stop Discovery). Returns true if one was open. The
 *  caller updates the UI itself: onClose is detached first. */
export function stopLocalWsBridge(): boolean {
  if (socket === null) {
    return false;
  }
  const closing = socket;
  socket = null;
  closing.onclose = null;
  closing.close();
  return true;
}
