// Motion Detection context-menu row (Onvif Event > Motion Detection) --
// requested directly by the user; see
// docs/player/10-onvif-metadata-overlay.md's REQ-PLY-136/137/138/144 in the
// rtsp-over-websocket player library for the full spec this implements
// against.
//
// The player element (`<rtsp-over-websocket>`) only owns the context-menu UI
// and the ROI/blink overlay -- it has no `eventsources.cgi` access of its
// own (same reasoning `earlyFireDetection.ts`/`device.ts`'s own Temperature
// Difference rule catalog already documents). `device.ts` already fetches
// the ROI catalog once, eagerly, as soon as the `motionDetection` capability
// is detected (`if (player.motionDetection) { ... getMotionDetectionConfig
// ... }`) -- this module adds a *second* trigger on top of that one: every
// time the "Motion Detection" Show/Hide switch is turned back on (not just
// the first time), re-fetch the ROI catalog, so a channel's ROI
// configuration changed since connecting is picked up the next time the
// user re-shows the overlay, without needing a full reconnect.

import { state } from './state';

function onMotionDetectionShow(event: any): void {
  try {
    const detail = event.detail as { channel: number; visible: boolean };
    if (!detail.visible) return;
    const player = state.getSelectedPlayer();
    if (player === null) return;
    const channelIndex = Math.max(0, Number(detail.channel) - 1);

    state
      .getSunapiManager()
      .getMotionDetectionConfig(channelIndex)
      .then((config: any) => {
        player.motionDetectionRois = config?.rois ?? [];
      })
      .catch((error: any) => {
        console.error('getMotionDetectionConfig', error);
      });
  } catch (error) {
    console.error(error);
  }
}

/** Called from playerEvents.ts's setupPlayerEvents() for every
 *  `<rtsp-over-websocket>` element found on the page, same "one listener per
 *  element" shape as `setupEarlyFireDetection()` -- unlike that module,
 *  there's no poll/page-level reading listener to attach once here (this
 *  endpoint has no poll, same "one-shot ROI catalog fetch" reasoning
 *  `device.ts`'s own eager fetch already established), so this is just the
 *  one element listener. */
export function setupMotionDetection(element: any): void {
  element.addEventListener('motiondetectionshow', onMotionDetectionShow);
}
