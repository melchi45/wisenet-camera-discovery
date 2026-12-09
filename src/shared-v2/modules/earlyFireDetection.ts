// Early Fire Detection context-menu group (Onvif Event > Smoke / Early Fire
// Detection rows) -- requested directly by the user; see
// docs/player/10-onvif-metadata-overlay.md's REQ-PLY-121/REQ-PLY-124 in the
// rtsp-over-websocket player library for the full spec this implements
// against.
//
// The player element (`<rtsp-over-websocket>`) only owns the context-menu UI
// and the two overlay toggles ("Smoke" object filtering, "Early Fire
// Detection" rule box/temperature overlay) -- it has no `eventsources.cgi`
// access of its own (same reasoning device.ts already documents for
// Temperature Difference's rule catalog). This module does the actual SUNAPI
// REST work:
//   - Listens for the player's own 'earlyfiredetectionshow' event (dispatched
//     by the "Early Fire Detection" Show/Hide switch's onChange).
//   - On Show: fetches the rule catalog once via
//     SunapiManager.getEarlyFireDetectionConfig()/getEarlyFireDetectionOptions(),
//     pushes it into the player via `earlyFireDetectionRules`, then starts
//     the 1s `action=check` poll (`startEarlyFireDetectionPolling()`,
//     requested directly by the user).
//   - On Hide: stops the poll.
//   - A persistent listener on state.getSunapiManager()'s own
//     'earlyfiredetectionreading' event forwards every poll tick's readings
//     into the player via `earlyFireDetectionReadings`.

import { state } from './state';

let readingListenerAttached = false;

function onEarlyFireDetectionShow(event: any): void {
  try {
    const detail = event.detail as { channel: number; visible: boolean };
    const player = state.getSelectedPlayer();
    if (player === null) return;
    const channelIndex = Math.max(0, Number(detail.channel) - 1);
    const sunapiManager = state.getSunapiManager();

    if (!detail.visible) {
      sunapiManager.stopEarlyFireDetectionPolling();
      return;
    }

    Promise.all([sunapiManager.getEarlyFireDetectionConfig(channelIndex), sunapiManager.getEarlyFireDetectionOptions(channelIndex)])
      .then(([config, options]: [any, any]) => {
        player.earlyFireDetectionRules = config ? config.rules.map((rule: any) => ({ ...rule, temperatureUnit: options?.temperatureUnit })) : [];
        sunapiManager.startEarlyFireDetectionPolling(channelIndex);
      })
      .catch((error: any) => {
        console.error('getEarlyFireDetectionConfig/getEarlyFireDetectionOptions', error);
      });
  } catch (error) {
    console.error(error);
  }
}

function onEarlyFireDetectionReading(event: any): void {
  try {
    const detail = event.detail as { channel: number; temperatureUnit?: string; readings: any[] };
    const player = state.getSelectedPlayer();
    if (player === null) return;
    player.earlyFireDetectionReadings = detail.readings;
  } catch (error) {
    console.error('onEarlyFireDetectionReading', error);
  }
}

/** Called from playerEvents.ts's setupPlayerEvents() for every
 *  `<rtsp-over-websocket>` element found on the page (there is exactly one
 *  in src/shared-v2/window.html today), plus once, here, to attach the
 *  state.getSunapiManager() reading listener -- state.getSunapiManager()
 *  lazily creates one stable instance per page session (see state.ts, same
 *  reasoning sipCall.ts's own setupSipCall() gives), safe to attach well
 *  before any device is actually connected. */
export function setupEarlyFireDetection(element: any): void {
  element.addEventListener('earlyfiredetectionshow', onEarlyFireDetectionShow);

  if (!readingListenerAttached) {
    readingListenerAttached = true;
    state.getSunapiManager().addEventListener('earlyfiredetectionreading', onEarlyFireDetectionReading);
  }
}
