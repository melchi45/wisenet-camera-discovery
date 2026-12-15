// SIP call status over the SUNAPI WebSocket DataStream -- SRS FR-8.15.
//
// Page glue for sipCallStatusChannel.ts (the DOM-free, unit-tested core --
// protocol, rules and fallback are documented there). This file only supplies
// the real dependencies:
//
//  - Transport: the native messaging host (createNativeWebSocket). A browser
//    WebSocket cannot answer the endpoint's Digest 401 -- verified on Edge
//    Canary 161: URL userinfo, a prior XHR digest and
//    chrome.webRequest.onAuthRequired all fail -- so this is extension-only
//    (IS_EXTENSION); the nodejs example target keeps action=check polling.
//  - SIP gating: SunapiManager.supportSIP, i.e. attributes.cgi's
//    `Network/Support/SIP` as detectSipSupport() read it for the connected
//    model. The same flag gates the polling, so a non-SIP model gets neither.
//  - Polling pause/resume: SunapiManager's stopSipCallPolling()/
//    startSipCallPolling() -- TypeScript-private in
//    @melchi45/rtsp-over-websocket's SunapiManager.ts but real runtime methods
//    (both idempotent). There is no public "pause polling, keep supportSIP"
//    API; the public detectSipSupport(null) would also flip supportSIP false.
//    Feature-detected: if a future package drops them, the channel never
//    opens and polling simply stays on.

import { state } from './state';
import { applySipStatusFromSocket } from './sipCall';
import { createNativeWebSocket } from '../../shared/scripts/nativeWebSocketTransport';
import { SipCallStatusChannel, SipPollingControl, buildSipDataStreamUrl } from './sipCallStatusChannel';

declare var IS_EXTENSION: boolean;

function pollingControl(): SipPollingControl | null {
  const manager: any = state.getSunapiManager();
  if (typeof manager.stopSipCallPolling !== 'function' || typeof manager.startSipCallPolling !== 'function') {
    return null;
  }
  return {
    stop: () => manager.stopSipCallPolling(),
    start: () => manager.startSipCallPolling(),
  };
}

function isSipSupported(): boolean {
  return state.getSunapiManager().supportSIP === true;
}

let channel: SipCallStatusChannel | null = null;

function getChannel(): SipCallStatusChannel {
  if (channel === null) {
    channel = new SipCallStatusChannel({
      openSocket: (url, auth) => createNativeWebSocket(url, auth) as any,
      // Read lazily: the manager instance is stable, but feature detection is
      // cheap and keeps this honest if the package changes underneath.
      get polling() {
        return pollingControl();
      },
      isSipSupported,
      onStatus: (callState, testCallState, data) => {
        console.info('[sipCall] sip status (wss)', JSON.stringify(data));
        applySipStatusFromSocket(callState as any, testCallState as any);
      },
      log: (message, detail) => {
        if (detail === undefined) {
          console.info('[sipCallStatusSocket] ' + message);
        } else {
          console.info('[sipCallStatusSocket] ' + message, detail);
        }
      },
    });
  }
  return channel;
}

/** Called from device.ts's initSunapiManager() right after
 *  detectSipSupport(attributes) -- only does anything in the extension and
 *  only for a model whose attributes.cgi reports Network/Support/SIP. */
export function startSipCallStatusSocket(): void {
  if (!IS_EXTENSION) {
    return;
  }
  if (!isSipSupported()) {
    stopSipCallStatusSocket();
    return;
  }
  const device: any = state.device;
  const url = buildSipDataStreamUrl({
    host: device.cameraIp || device.hostname,
    port: device.port,
    secure: device.protocol === 'https',
  });
  getChannel().start(url, { username: device.username || device.user || '', password: device.password || '' });
}

/** Called from sipCall.ts's resetSipCall() -- every SUNAPI Off / reconnect /
 *  device-change / init-failure path. Does NOT restart polling. */
export function stopSipCallStatusSocket(): void {
  if (channel !== null) {
    channel.stop();
  }
}
