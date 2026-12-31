// Player custom-element event wiring -- SRS FR-14. Registers every event
// listed in FR-14.1 on each <rtsp-over-websocket> element found on the
// page, plus the non-listener per-element defaults (FR-14.2) and the
// #player_list/#port/#framedrop/#iframe seeding that happens in the same
// source region as the original.

import { createEl, changedebug, fastJsonStringfy, changertsp } from './helpers';
import { state } from './state';
import { onError, onmeta, onClose, onResize, onstatechange, oncapture, onstatistics, onWaiting, onPlayerStateChange } from './videoControl';
import { ontimestamp, onchangespeed } from './playback';
import { onchangemute, onchangevolume } from './audio';
import { onPlayerFullscreenChange } from './screen';
import { onchangetimezone, onchangeprotocol } from './device';
import { setupEarlyFireDetection } from './earlyFireDetection';
import { setupMotionDetection } from './motionDetection';
import { fanOut } from './playerEventHub';

declare var IS_EXTENSION: boolean;

/** Log-only stub, shared by changedevicetype/changeprofilenumber/
 *  changeprofile/changechannel/changehostname/changeport/
 *  changebestshotfilter/changebestshot -- kept as one function per event
 *  name (not literally merged) to preserve each one's own log message
 *  text exactly, including onchangedevicetype's own copy-paste artifact
 *  (it logs "onchangeprofilenumber: ..." in the original, not
 *  "onchangedevicetype: ..." -- preserved verbatim, not corrected). */
function onchangedevicetype(event: any): void {
  try {
    changedebug('onchangeprofilenumber: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

function onchangeprofilenumber(event: any): void {
  try {
    changedebug('onchangeprofilenumber: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

function onchangeprofile(event: any): void {
  try {
    changedebug('onchangeprofile: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

function onchangechannel(event: any): void {
  try {
    changedebug('onchangechannel: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

function onchangehostname(event: any): void {
  try {
    changedebug('onchangehostname: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

/** FR-14 table's one non-trivial log-target: also writes .https on
 *  getSelectedPlayer() -- NOT the event's own target element. Preserved
 *  exactly: if multiple players exist and the event fires on a
 *  non-selected one, this still writes to whichever player is currently
 *  selected in the dropdown, matching the original's own behavior.
 *
 *  **`src/shared-v2/`-only deviation**: outside the extension, this write
 *  is skipped -- device.ts's setupDevice() locks the actual connection
 *  scheme (`player.https`) to `document.location.protocol` (FR-4.10), and
 *  this line was the real, deeper cause of that lock silently breaking:
 *  selecting a discovered device sets `player.port` to that device's own
 *  port (`applyDiscoveredDeviceSelection()`, discovery.ts), the player
 *  custom element's own attribute setter for "port" dispatches
 *  'changeport' as a side effect regardless of extension/web, and this
 *  handler then set `.https = (port === 443)` -- which itself triggers the
 *  player's 'changeprotocol' event, flipping the http/https radios back
 *  via onchangeprotocol() below, one level removed from
 *  discovery.ts's own already-`IS_EXTENSION`-guarded radio-sync lines and
 *  invisible to a fix scoped to just that file. Guarding here (rather
 *  than only in onchangeprotocol()) also keeps the *actual* outgoing
 *  connection scheme (`player.https`) consistent with the locked radios,
 *  not just their visual state -- a locked-to-HTTP page should never
 *  attempt an HTTPS connection just because a selected camera happens to
 *  advertise port 443. Reported directly by the user with the exact
 *  repro (`http://localhost:8080`, selecting a discovered
 *  `https://.../index.htm` camera on port 443 flipped the toggle to
 *  HTTPS).
 *
 *  Only the two standard ports say anything about the scheme (v3.21): the
 *  original's `https = (port === 443)` turned HTTPS off for every camera on
 *  another HTTPS port, e.g. 8443. */
function onchangeport(event: any): void {
  try {
    changedebug('onchangeport: ' + fastJsonStringfy(event.detail));
    if (IS_EXTENSION) {
      const port = String(event.detail.port);
      if (port === '443' || port === '80') {
        state.getSelectedPlayer().https = port === '443';
      }
    }
  } catch (error) {
    console.error(error);
  }
}

function onchangeevent(event: any): void {
  try {
    changedebug('onchangeevent event!!!: ' + fastJsonStringfy(event.detail));
  } catch (error) {
    console.error(error);
  }
}

function onrtsp(rtsp: any): void {
  changertsp('RTSP: ' + rtsp.detail.message);
}

/** FR-2.18: a player of the multi-camera view. It is not in #player_list, and
 *  none of the page's own handlers or controls follow it. */
export function setupTilePlayer(element: any, handlers: Record<'statechange' | 'timestamp' | 'error' | 'meta' | 'statistics', (event: any) => void>): void {
  element.addEventListener('statechange', handlers.statechange);
  element.addEventListener('timestamp', handlers.timestamp);
  element.addEventListener('error', handlers.error);
  element.addEventListener('meta', handlers.meta);
  element.addEventListener('statistics', handlers.statistics);
  // Also needed with several players: the package removes every loader of the
  // document from ONE element, which throws for another element's.
  element.loading = false;
  element.framedrop = false;
  element.GMT = null;
  element.type = 'video';
}

/** Only one player feeds the page's shared controls: the selected one. With the
 *  channel grid (FR-5.5) the others play at the same time. `target`: the package
 *  never sets `currentTarget`. */
function ofSelected(handler: (event: any) => void): (event: any) => void {
  return (event) => {
    const selected = state.getSelectedPlayer();
    if (selected !== null && event?.target instanceof HTMLElement && event.target !== selected) return;
    handler(event);
  };
}

/** Connects a player to the page: every event, and the defaults of FR-14.2. */
export function registerPlayer(element: any): void {
  element.addEventListener('error', fanOut('error', ofSelected(onError)));
  element.addEventListener('meta', fanOut('meta', ofSelected(onmeta)));
  // The element accepts ONE listener per type (see playerEventHub.ts), so
  // the types other modules also need go through fanOut().
  element.addEventListener('close', fanOut('close', ofSelected(onClose)));
  element.addEventListener('resize', onResize);
  element.addEventListener('statechange', fanOut('statechange', ofSelected(onstatechange)));
  element.addEventListener('timestamp', fanOut('timestamp', ofSelected(ontimestamp)));
  element.addEventListener('capture', ofSelected(oncapture));
  element.addEventListener('statistics', fanOut('statistics', ofSelected(onstatistics)));
  element.addEventListener('waiting', fanOut('waiting', ofSelected(onWaiting)));
  element.addEventListener('playerstatechange', ofSelected(onPlayerStateChange));
  element.addEventListener('rtsp', fanOut('rtsp', ofSelected(onrtsp)));

  element.addEventListener('changedevicetype', ofSelected(onchangedevicetype));
  element.addEventListener('changeprofilenumber', ofSelected(onchangeprofilenumber));
  element.addEventListener('changeprofile', ofSelected(onchangeprofile));
  element.addEventListener('changechannel', ofSelected(onchangechannel));
  element.addEventListener('changehostname', ofSelected(onchangehostname));
  element.addEventListener('changemute', ofSelected(onchangemute));
  element.addEventListener('changevolume', ofSelected(onchangevolume));
  element.addEventListener('changeport', ofSelected(onchangeport));
  // FR-11.1 v3.03: mirror only -- no longer re-toggles .fullscreen.
  element.addEventListener('changefullscreen', onPlayerFullscreenChange);
  element.addEventListener('changebestshotfilter', ofSelected(onchangeevent));
  element.addEventListener('changebestshot', ofSelected(onchangeevent));
  element.addEventListener('changetimezone', ofSelected(onchangetimezone));
  element.addEventListener('changeprotocol', ofSelected(onchangeprotocol));
  element.addEventListener('changespeed', ofSelected(onchangespeed));

  // REQ-PLY-124 (rtsp-over-websocket): "Onvif Event" group's "Early Fire
  // Detection" Show/Hide toggle -- see earlyFireDetection.ts's own header
  // comment for why the actual SUNAPI REST work lives there instead of on
  // the player element itself.
  setupEarlyFireDetection(element);
  // REQ-PLY-144 (rtsp-over-websocket): "Onvif Event" group's "Motion
  // Detection" Show/Hide toggle -- re-fetches the ROI catalog every time
  // it's turned back on, see motionDetection.ts's own header comment.
  setupMotionDetection(element);

  // FR-14.2 -- `loading` is false since FR-6.15: the package's own loader
  // div could outlive Stop; streamLoader.ts draws the page's own instead.
  element.loading = false;
  element.framedrop = false;
  element.GMT = null;
  // Default Renderer Type to "video tag" -- matches #renderer_type's
  // default-selected <option>; setrenderertype() only runs on that
  // select's own change event, so without this the element's own
  // default would apply until the user touched the dropdown.
  element.type = 'video';
  // Same reasoning, for #audio_encoder_mode's default-selected <option>
  // ("auto") -- this actually matches RTSPOverWebSocket.ts's own default
  // already, so this line is a no-op today, but keeps this element's
  // property and the select's displayed value from silently drifting
  // apart if that default ever changes on either side.
  element.audioEncoderMode = 'auto';
}

export function setupPlayerEvents(): void {
  document.querySelectorAll('rtsp-over-websocket').forEach((element: any) => {
    registerPlayer(element);
    (document.getElementById('port') as HTMLInputElement).value = element.port;
    (document.getElementById('framedrop') as HTMLInputElement).value = element.framedrop;
    (document.getElementById('iframe') as HTMLInputElement).value = element.iframe;
    // FR-6.4 v2.92: #iframe is a real toggle now -- start it in step with the
    // player (window.html's `checked="false"` attribute renders it checked).
    (document.getElementById('iframe') as HTMLInputElement).checked = Boolean(element.iframe);

    document.getElementById('player_list')!.append(
      createEl('option', { value: element.id, text: element.id }),
    );
  });
}
