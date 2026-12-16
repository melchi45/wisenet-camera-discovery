// ONVIF event popups -- SRS FR-12.9, docs/window-ui/DESIGN.md "ONVIF event
// notifications". Requested directly by the user: pop up a short notice over
// the video when an ONVIF event fires, instead of only appending it to the
// ONVIF Information panel.
//
// Runs alongside videoControl.ts's onmeta() panel logging, not instead of
// it, and is independent of that panel's "Use" checkbox (state.useOnvif):
// turning the log off must not silence the alerts. Settings (on/off,
// duration, topic filter) live in the ⚙️ dashboard,
// src/component/settings-dashboard/'s OnvifToastSettings.

import { mountToastStack, type ToastStackController } from '../../component/toast/toast';
import { getOnvifToastSettings } from '../../component/settings-dashboard/settings-dashboard';
import {
  OnvifEventEdgeTracker,
  describeOnvifEvent,
  hasOnvifEventNotification,
  matchesTopicFilter,
  parseOnvifEventNotifications,
} from './onvifEvents';

let stack: ToastStackController | null = null;
const tracker = new OnvifEventEdgeTracker();

function openOnvifPanel(): void {
  const disclosure = document.getElementById('onvif_disclosure') as HTMLDetailsElement | null;
  if (disclosure === null) {
    return;
  }
  if (!disclosure.open) {
    disclosure.open = true; // fires 'toggle', which mountDisclosure() already handles.
  }
  disclosure.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

export function setupOnvifEventToast(): void {
  stack = mountToastStack({
    id: 'onvif_toast_stack',
    // The video itself, not #video-panel: in row (landscape) layout
    // #video-panel spans the whole left column, so its top-right corner is
    // far above the video. Follows the selected player.
    getAnchor: () => {
      const id = (document.getElementById('player_list') as HTMLSelectElement | null)?.value;
      return (id ? document.getElementById(id) : null) ?? document.querySelector('#video-panel rtsp-over-websocket');
    },
    maxVisible: 3,
    ariaLabel: 'ONVIF event notifications',
  });
}

/** Called from onmeta() with every 'meta' event's XML. `scope` keeps each
 *  player's event state separate (the player element's id). */
export function handleOnvifMetaForToast(xml: unknown, scope: string): void {
  if (stack === null || typeof xml !== 'string' || !hasOnvifEventNotification(xml)) {
    return;
  }
  const settings = getOnvifToastSettings();
  if (!settings.enabled) {
    return;
  }
  for (const notification of parseOnvifEventNotifications(xml)) {
    // The tracker sees every notification, filtered or not, so its on/off
    // state stays right when the filter changes later.
    if (!tracker.shouldNotify(scope, notification)) {
      continue;
    }
    const description = describeOnvifEvent(notification);
    if (!matchesTopicFilter(settings.topicFilter, notification, description.label)) {
      continue;
    }
    stack.show({
      title: description.label,
      meta: description.time,
      message: description.summary,
      detail: notification.topicPath,
      tone: description.tone,
      durationMs: settings.durationSec * 1000,
      onClick: openOnvifPanel,
    });
  }
}
