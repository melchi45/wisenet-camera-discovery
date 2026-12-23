// FR-1.6/FR-1.7 (src/shared-v2/-only): device list for the GitHub Pages
// static demo (FR-1.5) only.
//
// The Pages site has no examples/server.ts, so socket.ts's `/discover`
// WebSocket has nothing to talk to. Two other sources exist:
//
// - FR-1.6, the installed extension: its manifest lists
//   https://melchi45.github.io/* under externally_connectable.matches, which is
//   what makes `chrome.runtime.connect` exist on this page at all.
//   background.ts's onConnectExternal checks the port's origin again, sends the
//   devices it already knows (`wisenet-known-devices`), then every new result
//   (`wisenet-discover-result`, the same shape window.html gets inside the
//   extension), and starts or re-broadcasts discovery on
//   `wisenet-start-discovery`.
// - FR-1.7, the native host's local WebSocket discovery server
//   (localWsBridge.ts): works in any browser, as long as the extension's
//   "Local WebSocket discovery server" setting is on.
//
// Which one: `?transport=extension` or `?transport=ws` forces one; otherwise
// (auto) the extension is tried first and the local WebSocket is the fallback
// whenever the extension can't be reached or its port closes.
//
// Device list and discovery only (agreed scope): camera access from this
// https:// page is still limited by mixed content / CORS / certificate trust
// exactly as before.

import { addDiscoveredDeviceRow } from './discovery';
import { appendDiscoveryLogLine } from './helpers';
import { isStaticDemo, setStaticDemoBannerState } from './staticDemo';
import { isLocalWsBridgeOpen, localWsPortFromQuery, startLocalWsBridge, stopLocalWsBridge } from './localWsBridge';

declare var chrome: any;

/** Derived from src/chrome-extension/manifest.json's `key` (the first 32 hex
 *  digits of SHA-256 over the decoded key, mapped 0-f -> a-p), so it is the
 *  same for every unpacked install. A store build signed with a different key
 *  would have a different id and would not be found. */
const WISENET_EXTENSION_ID = 'ihcdpceodailngfjicepeliafblopphg';

export type BridgeTransport = 'auto' | 'extension' | 'ws';

/** `?transport=extension|ws`; anything else (or none) is `auto`. */
export function bridgeTransportFromQuery(search: string): BridgeTransport {
  const value = new URLSearchParams(search).get('transport');
  return value === 'extension' || value === 'ws' ? value : 'auto';
}

let port: any = null;

export function isExtensionBridgeMode(): boolean {
  return isStaticDemo();
}

function setDiscoveryButtons(connected: boolean): void {
  (document.getElementById('init') as HTMLButtonElement).disabled = connected;
  (document.getElementById('disconnect') as HTMLButtonElement).disabled = !connected;
}

function receiveDevice(device: any): void {
  appendDiscoveryLogLine(device);
  addDiscoveredDeviceRow(device);
}

function startWsTransport(requestDiscovery: boolean): void {
  startLocalWsBridge(localWsPortFromQuery(window.location.search), requestDiscovery, {
    onOpen: () => {
      setStaticDemoBannerState('connected-ws');
      setDiscoveryButtons(true);
    },
    onDevice: receiveDevice,
    onClose: () => {
      // Never opened (no server / refused) or dropped (host exited, setting
      // turned off): either way nothing is feeding the table any more.
      setStaticDemoBannerState('unavailable');
      setDiscoveryButtons(false);
    },
  });
}

/** Extension unreachable: fall back to the local WebSocket unless forced. */
function extensionUnavailable(transport: BridgeTransport, requestDiscovery: boolean): void {
  if (transport === 'auto') {
    startWsTransport(requestDiscovery);
    return;
  }
  setStaticDemoBannerState('unavailable');
  setDiscoveryButtons(false);
}

/** Connects (extension, local WebSocket, or extension then WebSocket) if not
 *  already connected, optionally asking for a new discovery round. Safe to
 *  call repeatedly. */
export function startExtensionBridge(requestDiscovery: boolean): void {
  if (port !== null) {
    if (requestDiscovery) {
      port.postMessage({ type: 'wisenet-start-discovery' });
    }
    return;
  }
  const transport = bridgeTransportFromQuery(window.location.search);
  if (transport === 'ws' || isLocalWsBridgeOpen()) {
    startWsTransport(requestDiscovery);
    return;
  }
  const runtime = typeof chrome !== 'undefined' ? chrome.runtime : undefined;
  if (!runtime || typeof runtime.connect !== 'function') {
    // Extension not installed (or this browser has no extension messaging).
    extensionUnavailable(transport, requestDiscovery);
    return;
  }
  let opened: any;
  try {
    opened = runtime.connect(WISENET_EXTENSION_ID);
  } catch (error) {
    extensionUnavailable(transport, requestDiscovery);
    return;
  }
  port = opened;
  opened.onMessage.addListener((message: any) => {
    if (!message) {
      return;
    }
    if (message.type === 'wisenet-known-devices' && Array.isArray(message.devices)) {
      setStaticDemoBannerState('connected');
      setDiscoveryButtons(true);
      message.devices.forEach(receiveDevice);
    } else if (message.type === 'wisenet-discover-result' && message.detail) {
      receiveDevice(message.detail);
    }
  });
  opened.onDisconnect.addListener(() => {
    // Reading lastError marks it handled (otherwise Chromium logs
    // "Unchecked runtime.lastError" when the extension isn't there).
    void runtime.lastError;
    if (port === opened) {
      port = null;
    }
    extensionUnavailable(transport, requestDiscovery);
  });
  if (requestDiscovery) {
    opened.postMessage({ type: 'wisenet-start-discovery' });
  }
}

/** Disconnects whichever source is active (Stop Discovery). The table keeps
 *  what it already has. Neither a port's own disconnect() nor a detached
 *  WebSocket close fires the close handlers, so the UI is updated here. */
export function stopExtensionBridge(): void {
  let stopped = stopLocalWsBridge();
  if (port !== null) {
    port.disconnect();
    port = null;
    stopped = true;
  }
  if (stopped) {
    setStaticDemoBannerState('disconnected');
    setDiscoveryButtons(false);
  }
}
