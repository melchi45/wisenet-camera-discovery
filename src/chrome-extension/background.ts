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

const AUTO_DISCOVERY_SETTING_KEY = 'autoDiscoveryEnabled';
const AUTO_DISCOVERY_DEFAULT = true;

function withAutoDiscoverySetting(callback) {
  chrome.storage.local.get({ [AUTO_DISCOVERY_SETTING_KEY]: AUTO_DISCOVERY_DEFAULT }, function (data) {
    callback(data[AUTO_DISCOVERY_SETTING_KEY]);
  });
}

function applyAutoDiscoverySetting(enabled) {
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

function getStoredWindowId(callback) {
  chrome.storage.session.get({ appWindowId: null }, function (data) {
    callback(data.appWindowId);
  });
}

function setStoredWindowId(id) {
  chrome.storage.session.set({ appWindowId: id });
}

function createAppWindow() {
  chrome.windows.create({
    url: chrome.runtime.getURL('window.html'),
    type: 'popup',
    width: 1024,
    height: 768
  }, function (createdWindow) {
    if (createdWindow) {
      setStoredWindowId(createdWindow.id);
    } else if (chrome.runtime.lastError) {
      console.error('[wisenet] Failed to create window:', chrome.runtime.lastError.message);
    }
  });
}

function openAppWindow() {
  getStoredWindowId(function (id) {
    if (id !== null) {
      chrome.windows.update(id, { focused: true, state: 'normal' }, function () {
        if (chrome.runtime.lastError) {
          // Window was closed since we created it.
          setStoredWindowId(null);
          createAppWindow();
        }
      });
      return;
    }
    createAppWindow();
  });
}

chrome.windows.onRemoved.addListener(function (windowId) {
  getStoredWindowId(function (id) {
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
    title: 'Open Wisenet IP Installer window',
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
    // src/shared/scripts/player-extension-ids.json — the same single source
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
socket.displayResult = function (data) {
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
      sendResponse({ devices: Object.values(socket.knownDevices) });
      return;
    }
    console.log("sender" + JSON.stringify(sender));
    console.log("message" + JSON.stringify(message));
  }
);
