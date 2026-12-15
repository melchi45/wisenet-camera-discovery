// FR-1.6 (src/shared-v2/-only): device list from the installed extension,
// for the GitHub Pages static demo (FR-1.5) only.
//
// The Pages site has no examples/server.ts, so socket.ts's `/discover`
// WebSocket has nothing to talk to. If the Wisenet extension is installed,
// its manifest lists https://melchi45.github.io/* under
// externally_connectable.matches, which is what makes `chrome.runtime.connect`
// exist on this page at all. background.ts's onConnectExternal checks the
// port's origin again, sends the devices it already knows
// (`wisenet-known-devices`), then every new result (`wisenet-discover-result`,
// the same shape window.html gets inside the extension), and starts or
// re-broadcasts discovery on `wisenet-start-discovery`.
//
// Device list and discovery only (agreed scope): nothing here reaches the
// native host, so camera access from this https:// page is still limited by
// mixed content / CORS / certificate trust exactly as before.

import { addDiscoveredDeviceRow } from './discovery';
import { appendDiscoveryLogLine } from './helpers';
import { isStaticDemo, setStaticDemoBannerState } from './staticDemo';

declare var chrome: any;

/** Derived from src/chrome-extension/manifest.json's `key` (the first 32 hex
 *  digits of SHA-256 over the decoded key, mapped 0-f -> a-p), so it is the
 *  same for every unpacked install. A store build signed with a different key
 *  would have a different id and would not be found. */
const WISENET_EXTENSION_ID = 'ihcdpceodailngfjicepeliafblopphg';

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

/** Connects to the extension if not already connected, optionally asking it
 *  to run (or re-broadcast) discovery. Safe to call repeatedly. */
export function startExtensionBridge(requestDiscovery: boolean): void {
  if (port !== null) {
    if (requestDiscovery) {
      port.postMessage({ type: 'wisenet-start-discovery' });
    }
    return;
  }
  const runtime = typeof chrome !== 'undefined' ? chrome.runtime : undefined;
  if (!runtime || typeof runtime.connect !== 'function') {
    // Extension not installed (or this browser has no extension messaging).
    setStaticDemoBannerState('unavailable');
    return;
  }
  let opened: any;
  try {
    opened = runtime.connect(WISENET_EXTENSION_ID);
  } catch (error) {
    setStaticDemoBannerState('unavailable');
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
    setStaticDemoBannerState('unavailable');
    setDiscoveryButtons(false);
  });
  if (requestDiscovery) {
    opened.postMessage({ type: 'wisenet-start-discovery' });
  }
}

/** Disconnects (Stop Discovery). The table keeps what it already has. A
 *  port's own disconnect() does not fire its onDisconnect, so the UI is
 *  updated here. */
export function stopExtensionBridge(): void {
  if (port === null) {
    return;
  }
  port.disconnect();
  port = null;
  setStaticDemoBannerState('disconnected');
  setDiscoveryButtons(false);
}
