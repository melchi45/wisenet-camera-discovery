// Manifest V3 service worker.
//
// Automatic discovery ("autoDiscoveryEnabled" on, the default) now runs
// directly in this service worker — no window at all, so there's nothing
// visible and no taskbar entry. It reuses the exact same
// scripts/socket.js that window.html uses for manual discovery, loaded
// via importScripts() (this is a classic, non-module service worker, so
// that's available). socket.js is guarded to skip every DOM access when
// `document` doesn't exist — see its own top comment — so it's safe to
// run headlessly here.
//
// Why this works despite MV3 tearing down idle service workers: a native
// messaging port (from chrome.runtime.connectNative) counts as active
// work for the service-worker lifecycle, the same way an open
// chrome.runtime.connect() port does. As long as socket.hostPort stays
// connected, Chrome shouldn't apply its normal ~30s idle timeout here.
//
// Earlier approaches that were tried and ruled out for "hidden" discovery:
//  - chrome.offscreen: chrome.runtime.connectNative is not available
//    inside an offscreen document at all (confirmed by testing — it
//    throws "chrome.runtime.connectNative is not a function" there).
//  - A window positioned off-screen or minimized: any real window still
//    gets a taskbar entry (that's an OS-level thing extension APIs can't
//    suppress), and state:'minimized' was unreliable for type:'popup'
//    windows in testing anyway.
//
// window.html is now purely an optional manual UI — opening it (toolbar
// icon, right-click menu, or an external {window:true}/{launch:true}/
// {discovery:true} message) just shows the installer; it has no effect
// on whether this service worker is doing automatic discovery.
importScripts('scripts/socket.js');

// --- Local WebSocket discovery server (opt-in, alongside externally_connectable) ---
//
// The server itself lives in the native host (wisenet-udp-host.ts,
// "discoveryServerStart"/"discoveryServerStop") because an MV3 service worker
// cannot listen on a socket. This block only tells the host to start/stop it
// from the user's setting and records what the host reports back, for the
// settings UI (src/shared-v2/modules/localDiscoveryServerSettings.ts) to show.
// The externally_connectable channels further down are unchanged by this.
// Spec: docs/local-ws-discovery-server/ (MRD/PRD/SRS/DESIGN/TC).
//
// Setting lives in chrome.storage.local (NOT the settings dashboard's
// localStorage): this service worker has no localStorage, and it is the one
// that has to act on the setting. Status goes to chrome.storage.session -- it
// describes the running host process, so it must not survive a browser restart.
//
// The server only exists while this service worker holds the native host
// port, i.e. while automatic discovery is running (socket.start() below).
const LOCAL_DISCOVERY_SERVER_SETTING_KEY = 'localDiscoveryServer';
const LOCAL_DISCOVERY_SERVER_STATUS_KEY = 'localDiscoveryServerStatus';
const LOCAL_DISCOVERY_SERVER_DEFAULTS = {
  enabled: false,
  port: 47711,
  // Same as manifest.json's externally_connectable.matches origins -- keep in step.
  allowedOrigins: ['http://my.localhost', 'https://melchi45.github.io'],
  token: '',
};

interface LocalDiscoveryServerSettings {
  enabled: boolean;
  port: number;
  allowedOrigins: string[];
  token: string;
}

function normalizeLocalDiscoveryServerSettings(raw: any): LocalDiscoveryServerSettings {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: value.enabled === true,
    port: Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535
      ? value.port
      : LOCAL_DISCOVERY_SERVER_DEFAULTS.port,
    allowedOrigins: Array.isArray(value.allowedOrigins)
      ? value.allowedOrigins.filter(function (origin: unknown) { return typeof origin === 'string' && origin.trim() !== ''; })
      : LOCAL_DISCOVERY_SERVER_DEFAULTS.allowedOrigins.slice(),
    token: typeof value.token === 'string' ? value.token : '',
  };
}

function generateLocalDiscoveryServerToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function setLocalDiscoveryServerStatus(status: Record<string, unknown>): void {
  void chrome.storage.session.set({ [LOCAL_DISCOVERY_SERVER_STATUS_KEY]: Object.assign({ updatedAt: Date.now() }, status) });
}

function postToNativeHost(message: Record<string, unknown>): boolean {
  if (socket.hostPort === null) {
    return false;
  }
  try {
    socket.hostPort.postMessage(message);
    return true;
  } catch (error) {
    return false; // port closed between the check and the call; onHostDisconnect follows
  }
}

function applyLocalDiscoveryServerSetting(): void {
  chrome.storage.local.get({ [LOCAL_DISCOVERY_SERVER_SETTING_KEY]: null }, function (data) {
    const settings = normalizeLocalDiscoveryServerSettings(data[LOCAL_DISCOVERY_SERVER_SETTING_KEY]);
    if (settings.enabled && settings.token === '') {
      // First enable: mint the token here, the one place that always runs.
      // Saving it fires storage.onChanged, which calls this function again.
      settings.token = generateLocalDiscoveryServerToken();
      void chrome.storage.local.set({ [LOCAL_DISCOVERY_SERVER_SETTING_KEY]: settings });
      return;
    }
    if (!settings.enabled) {
      postToNativeHost({ command: 'discoveryServerStop' });
      setLocalDiscoveryServerStatus({ state: 'off' });
      return;
    }
    const sent = postToNativeHost({
      command: 'discoveryServerStart',
      port: settings.port,
      allowedOrigins: settings.allowedOrigins,
      token: settings.token,
    });
    setLocalDiscoveryServerStatus(sent ? { state: 'starting', port: settings.port } : { state: 'waiting-for-host' });
  });
}

function onLocalDiscoveryServerHostMessage(message: any): void {
  if (message.type === 'discoveryServerStarted') {
    setLocalDiscoveryServerStatus({ state: 'running', port: message.port, mcp: message.mcp });
  } else if (message.type === 'discoveryServerStopped') {
    setLocalDiscoveryServerStatus({ state: 'off' });
  } else if (message.type === 'discoveryServerError') {
    setLocalDiscoveryServerStatus({ state: 'error', code: message.code || '', message: message.message || '' });
  }
}

// socket.ts (shared with window.html, left untouched) registers
// socket.onHostMessage/onHostDisconnect on the native port inside start(),
// reading the properties at that moment -- so wrapping them here, before any
// start() can run (every caller below is async), is enough to see the host's
// discoveryServer* replies without socket.ts logging them as unknown.
const originalSocketOnHostMessage = socket.onHostMessage;
socket.onHostMessage = function (message: any) {
  if (message && typeof message.type === 'string' && message.type.indexOf('discoveryServer') === 0) {
    onLocalDiscoveryServerHostMessage(message);
    return;
  }
  if (message && message.type === 'deviceChange') {
    onDeviceChange(message.change);
    return;
  }
  originalSocketOnHostMessage.call(socket, message);
  if (message && message.type === 'started') {
    startChangeWatchIfEnabled(); // a new host process, now able to search
  }
};

const originalSocketOnHostDisconnect = socket.onHostDisconnect;
socket.onHostDisconnect = function () {
  originalSocketOnHostDisconnect.call(socket);
  applyLocalDiscoveryServerSetting(); // host gone -> 'waiting-for-host' (or 'off')
};

const originalSocketStart = socket.start;
socket.start = function (...args: any[]) {
  const wasConnected = socket.hostPort !== null;
  originalSocketStart.apply(socket, args as any);
  // Only on a NEW host connection: start() on a connected host just
  // re-broadcasts, and restarting the server there would drop its clients.
  if (!wasConnected && socket.hostPort !== null) {
    applyLocalDiscoveryServerSetting();
  }
};

const originalSocketStop = socket.stop;
socket.stop = function (...args: any[]) {
  originalSocketStop.apply(socket, args as any);
  // Our own port.disconnect() fires no onDisconnect here; the host exits on
  // stdin end and takes the server with it.
  applyLocalDiscoveryServerSetting();
};

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName === 'local' && LOCAL_DISCOVERY_SERVER_SETTING_KEY in changes) {
    applyLocalDiscoveryServerSetting();
  }
});

// --- Desktop notifications about changed cameras (FR-12.14, opt-in) ---
//
// The native host compares the discovery rounds (src/nodejs/mcpWatch.ts) while
// this service worker holds its port; here they are only shown. Edited in the
// ⚙️ Settings dashboard (src/shared-v2/modules/changeNotificationSettings.ts).
const CHANGE_NOTIFICATION_SETTING_KEY = 'notifyDeviceChanges';
/** Changes of one search arrive together and become one notification. */
const CHANGE_NOTIFICATION_DELAY_MS = 1000;
const CHANGE_NOTIFICATION_LINES = 4;
const changeLines: string[] = [];

function startChangeWatchIfEnabled(): void {
  chrome.storage.local.get({ [CHANGE_NOTIFICATION_SETTING_KEY]: false }, function (data) {
    if (data[CHANGE_NOTIFICATION_SETTING_KEY] === true) {
      postToNativeHost({ command: 'changeWatchStart' });
    }
  });
}

function changeLine(change: any): string {
  const device = change.device;
  const name = device.name ? device.name + ' (' + device.ip + ')' : String(device.ip);
  switch (change.type) {
    case 'device.added': return chrome.i18n.getMessage('notifyAdded', [name]);
    case 'device.gone': return chrome.i18n.getMessage('notifyGone', [name]);
    case 'device.addressChanged': return chrome.i18n.getMessage('notifyAddress', [String(device.name || device.mac), String(change.previousIp), String(device.ip)]);
    default: return chrome.i18n.getMessage('notifyChanged', [name]);
  }
}

function showChangeNotification(): void {
  const lines = changeLines.splice(0);
  const shown = lines.slice(0, CHANGE_NOTIFICATION_LINES);
  if (lines.length > shown.length) {
    shown.push(chrome.i18n.getMessage('notifyMore', [String(lines.length - shown.length)]));
  }
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: chrome.i18n.getMessage('notifyTitle'),
    message: shown.join('\n'),
  });
}

function onDeviceChange(change: any): void {
  if (!change || !change.device) {
    return;
  }
  if (changeLines.length === 0) {
    setTimeout(showChangeNotification, CHANGE_NOTIFICATION_DELAY_MS);
  }
  changeLines.push(changeLine(change));
}

chrome.notifications.onClicked.addListener(function (id) {
  chrome.notifications.clear(id);
  openAppWindow();
});

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName === 'local' && CHANGE_NOTIFICATION_SETTING_KEY in changes) {
    postToNativeHost({ command: changes[CHANGE_NOTIFICATION_SETTING_KEY].newValue === true ? 'changeWatchStart' : 'changeWatchStop' });
  }
});

const AUTO_DISCOVERY_SETTING_KEY = 'autoDiscoveryEnabled';
const AUTO_DISCOVERY_DEFAULT = true;

function withAutoDiscoverySetting(callback: (enabled: boolean) => void) {
  chrome.storage.local.get({ [AUTO_DISCOVERY_SETTING_KEY]: AUTO_DISCOVERY_DEFAULT }, function (data) {
    callback(data[AUTO_DISCOVERY_SETTING_KEY]);
  });
}

function applyAutoDiscoverySetting(enabled: boolean) {
  console.log('[wisenet] applyAutoDiscoverySetting(' + enabled + ')');
  if (enabled) {
    socket.start();
  } else {
    socket.stop();
  }
}

function loadAutoDiscoverySetting() {
  withAutoDiscoverySetting(applyAutoDiscoverySetting);
}

chrome.runtime.onStartup.addListener(loadAutoDiscoverySetting);
chrome.runtime.onInstalled.addListener(loadAutoDiscoverySetting);
loadAutoDiscoverySetting();

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName === 'local' && AUTO_DISCOVERY_SETTING_KEY in changes) {
    // newValue is undefined when the key is removed rather than set to
    // false — fall back to the code default instead of treating that as
    // "disabled".
    var newValue = changes[AUTO_DISCOVERY_SETTING_KEY].newValue;
    applyAutoDiscoverySetting(newValue === undefined ? AUTO_DISCOVERY_DEFAULT : newValue);
  }
});

// --- window.html: a purely manual/optional UI from here on ---
//
// appWindowId is kept in chrome.storage.session rather than a plain
// module-level variable: MV3 service workers are torn down after a short
// idle period (their top-level state resets each time they wake back up),
// but chrome.storage.session survives that and only clears when the
// browser itself closes. Without this, the service worker "forgets" a
// window it already created after ~30s idle and opens a duplicate one on
// the next click.

function getStoredWindowId(callback: (id: number | null) => void) {
  chrome.storage.session.get({ appWindowId: null }, function (data) {
    callback(data.appWindowId);
  });
}

function setStoredWindowId(id: number | null | undefined) {
  void chrome.storage.session.set({ appWindowId: id });
}

// `minimized` (FR-12.12, the startup option): chrome.windows.create() refuses
// state:'minimized' together with width/height, so the window is created at
// its usual size and minimized right after.
function createAppWindow(minimized?: boolean) {
  chrome.windows.create({
    url: chrome.runtime.getURL('window.html'),
    type: 'popup',
    width: 1024,
    height: 768
  }, function (createdWindow) {
    if (createdWindow) {
      setStoredWindowId(createdWindow.id);
      if (minimized === true) {
        chrome.windows.update(createdWindow.id!, { state: 'minimized' }, function () {
          if (chrome.runtime.lastError) {
            console.warn('[wisenet] Could not minimize the window:', chrome.runtime.lastError.message);
          }
        });
      }
    } else if (chrome.runtime.lastError) {
      console.error('[wisenet] Failed to create window:', chrome.runtime.lastError.message);
    }
  });
}

function openAppWindow(minimized?: boolean) {
  getStoredWindowId(function (id: number | null) {
    if (id !== null && minimized === true) {
      // Already open (e.g. restored with the session): leave it as it is.
      return;
    }
    if (id !== null) {
      chrome.windows.update(id, { focused: true, state: 'normal' }, function () {
        if (chrome.runtime.lastError) {
          // Window was closed since we created it.
          setStoredWindowId(null);
          createAppWindow(minimized);
        }
      });
      return;
    }
    createAppWindow(minimized);
  });
}

// --- Open the window when the browser starts (FR-12.12, opt-in) ---
//
// Edited in the ⚙️ Settings dashboard (src/shared-v2/modules/
// startupWindowSettings.ts). Stored in chrome.storage.local, not the page's
// localStorage, because this service worker has no localStorage. Default off.
//
// "When the browser starts" = the first time this service worker runs in a
// browser session. chrome.runtime.onStartup alone is not enough: checked in
// Edge Canary, an unpacked extension loaded with --load-extension gets
// onInstalled with reason "install" on every browser start, and never
// onStartup. So the decision is keyed to a chrome.storage.session flag
// (cleared when the browser closes, kept across service-worker restarts): the
// first run of a session opens the window, later wake-ups do not. onStartup
// stays registered so the worker is started at browser startup at all.
// onInstalled with reason "update" (a reload of the unpacked extension, or a
// new version) marks the session as handled, so reloading does not open a
// window; "install" does not need to -- a genuine first install has no stored
// setting, so the option is off.
const OPEN_WINDOW_ON_STARTUP_KEY = 'openWindowOnStartup';
const STARTUP_WINDOW_HANDLED_KEY = 'startupWindowHandled';
// Lets onInstalled, dispatched right after this script runs, win the race
// against the top-level check.
const STARTUP_WINDOW_CHECK_DELAY_MS = 1000;

function normalizeOpenWindowOnStartup(raw: any) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return { enabled: value.enabled === true, minimized: value.minimized === true };
}

let startupWindowDecided = false;

function markStartupWindowHandled() {
  startupWindowDecided = true;
  void chrome.storage.session.set({ [STARTUP_WINDOW_HANDLED_KEY]: true });
}

function openWindowIfFirstRunOfSession() {
  if (startupWindowDecided) {
    return;
  }
  chrome.storage.session.get({ [STARTUP_WINDOW_HANDLED_KEY]: false }, function (session) {
    if (startupWindowDecided || session[STARTUP_WINDOW_HANDLED_KEY] === true) {
      startupWindowDecided = true;
      return;
    }
    markStartupWindowHandled();
    chrome.storage.local.get({ [OPEN_WINDOW_ON_STARTUP_KEY]: null }, function (data) {
      const setting = normalizeOpenWindowOnStartup(data[OPEN_WINDOW_ON_STARTUP_KEY]);
      if (setting.enabled) {
        openAppWindow(setting.minimized);
      }
    });
  });
}

chrome.runtime.onStartup.addListener(openWindowIfFirstRunOfSession);
chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason === 'update') {
    markStartupWindowHandled();
  }
});
setTimeout(openWindowIfFirstRunOfSession, STARTUP_WINDOW_CHECK_DELAY_MS);

chrome.windows.onRemoved.addListener(function (windowId) {
  getStoredWindowId(function (id: number | null) {
    if (windowId === id) {
      setStoredWindowId(null);
    }
  });
});

chrome.action.onClicked.addListener(function () {
  openAppWindow();
});

chrome.runtime.onInstalled.addListener(function () {
  chrome.contextMenus.create({
    id: 'open-installer-window',
    title: chrome.i18n.getMessage('openWindow'), // _locales/: the browser's language, not the page's
    contexts: ['action']
  });
});

chrome.contextMenus.onClicked.addListener(function (info) {
  if (info.menuItemId === 'open-installer-window') {
    openAppWindow();
  }
});

chrome.runtime.onMessageExternal.addListener(
  function (message, sender, sendResponse) {
    console.log("sender" + JSON.stringify(sender));
    console.log("message" + JSON.stringify(message));
    // SECURITY: only act on messages from one of our own known player
    // extensions (socket.playerExtensionIds, substituted at build time from
    // src/common/scripts/player-extension-ids.json — the same single source
    // of truth manifest.json's externally_connectable.ids is built from).
    // manifest.json already restricts WHO can send here at the platform
    // layer, but this is defense in depth: without it, any extension allowed
    // through could start discovery or pop open the app window. A message
    // from any other sender (or one with no id) is acknowledged as rejected
    // and otherwise ignored.
    const allowedIds: string[] = Array.isArray(socket.playerExtensionIds) ? socket.playerExtensionIds : [];
    if (!sender || typeof sender.id !== 'string' || allowedIds.indexOf(sender.id) === -1) {
      console.warn('onMessageExternal: ignoring message from unrecognized sender', sender && sender.id);
      sendResponse({ success: false, error: 'unrecognized sender' });
      return;
    }
    if (message.discovery) {
      // Discovery already runs continuously in this service worker; just
      // make sure it's going (or re-broadcast if it already is). This
      // does NOT open window.html — that's what "window" is for below,
      // and callers like react-wisenet-player explicitly send
      // {window:false, discovery:true} to ask for exactly that.
      if (socket.hostPort !== null) {
        socket.broadcast();
      } else {
        socket.start();
      }
    }
    if (message.window || message.launch) {
      openAppWindow();
    }
    sendResponse({ success: true });
  }
);

// --- Web discovery bridge (GitHub Pages static demo) ---
//
// The static demo page on GitHub Pages (src/shared-v2/modules/
// extensionBridge.ts, SRS FR-1.6) has no examples/server.ts behind it, so it
// connects here instead with chrome.runtime.connect(<this extension's id>)
// and gets the device list this service worker's discovery already holds,
// then every new result as it arrives. Device list and discovery only: the
// page gets no access to the native host or to any other extension API.
//
// SECURITY: manifest.json's externally_connectable.matches already limits
// which pages can open a port, but this is a LAN device list (IP/MAC/model),
// so the port's own origin is checked again here and anything else is
// disconnected straight away. Ports from other extensions (no origin, only
// an id) are refused too -- onMessageExternal above is their channel.
const WEB_DISCOVERY_ORIGINS = ['https://melchi45.github.io'];
const webDiscoveryPorts = new Set<chrome.runtime.Port>();

function postToWebDiscoveryPorts(message: unknown): void {
  webDiscoveryPorts.forEach(function (port) {
    try {
      port.postMessage(message);
    } catch (error) {
      // Port closed between onDisconnect and this call; drop it.
      webDiscoveryPorts.delete(port);
    }
  });
}

// socket.ts's onDevice() calls socket.displayResult(), which records the
// device in socket.knownDevices (in this service worker there is no
// document, so that's all it does). Wrapping it is how every new result,
// whichever round produced it, reaches the open web ports.
const originalDisplayResult = socket.displayResult;
socket.displayResult = function (data: any) {
  originalDisplayResult.call(socket, data);
  if (webDiscoveryPorts.size > 0 && data && socket.knownDevices[data.chIP]) {
    postToWebDiscoveryPorts({ type: 'wisenet-discover-result', detail: socket.knownDevices[data.chIP] });
  }
};

chrome.runtime.onConnectExternal.addListener(function (port) {
  const origin = port.sender && port.sender.origin;
  if (typeof origin !== 'string' || WEB_DISCOVERY_ORIGINS.indexOf(origin) === -1) {
    console.warn('onConnectExternal: refusing port from', origin || (port.sender && port.sender.id));
    port.disconnect();
    return;
  }
  webDiscoveryPorts.add(port);
  port.onDisconnect.addListener(function () {
    webDiscoveryPorts.delete(port);
  });
  port.onMessage.addListener(function (message) {
    if (message && message.type === 'wisenet-start-discovery') {
      // Same as onMessageExternal's {discovery:true}: start, or re-broadcast
      // if discovery is already running.
      if (socket.hostPort !== null) {
        socket.broadcast();
      } else {
        socket.start();
      }
    }
  });
  port.postMessage({ type: 'wisenet-known-devices', devices: Object.values(socket.knownDevices) });
});

chrome.runtime.onMessage.addListener(
  function (message, sender, sendResponse) {
    // window.js asks for this on load to catch up on devices automatic
    // mode already found before the window existed — see socket.js's
    // knownDevices comment for why a live broadcast alone isn't enough.
    if (message && message.type === 'wisenet-request-known-devices') {
      sendResponse({
        devices: Object.values(socket.knownDevices),
        onvif: { devices: Object.values(socket.knownOnvif.devices), oldHost: socket.knownOnvif.oldHost },
      });
      return;
    }
    console.log("sender" + JSON.stringify(sender));
    console.log("message" + JSON.stringify(message));
  }
);
