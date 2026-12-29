// FR-4.11 (src/shared-v2/-only): applying a connection-target change
// (Discovery row/topology selection, #hostname/#port/HTTP-HTTPS/#channel/
// #profile/#device_type/#username/#password) while the player may be
// Playing/Paused.
//
// Real bug, reported directly by the user: selecting 192.168.44.33 in the
// Discovery list after watching 192.168.44.32 (or editing Hostname/Port/
// User/Password/Channel) left the video on .32. Two independent causes:
//
// 1. Each handler only wrote the new value onto the <rtsp-over-websocket>
//    element (only the row-select path stopped it first), so a running
//    stream just kept going against the old target.
// 2. Even after a manual Stop -> Play, the element reused its existing
//    internal `StreamPlayer` (`element.player`): `RTSPOverWebSocket.play()`
//    only constructs one when `this.player` is null, and that constructor
//    bakes in the sunapiClient (RTSP digest answers are computed by
//    `security.cgi?msubmenu=digestauth` on THAT client's device) and the
//    transportFactory (native-host bypass) attached at construction time.
//    `element.sunapiClient = null` (row select / SUNAPI Off) only detaches
//    it from the element's own SunapiManager -- it does NOT discard
//    `element.player` (only a non-null assignment does, see that setter's
//    own comment in @melchi45/rtsp-over-websocket) -- so the next play()
//    kept asking the OLD device (.32) to compute the digest for the new one.
//
// Fix: every connection-target change goes through
// applyConnectionTargetChange(), which (a) stops a Playing/Paused stream,
// (b) discards the stale `element.player` so the next play() builds a fresh
// one from the current attributes/sunapiClient/transportFactory, and (c)
// applies the change (re-running the SUNAPI chain if requested and SUNAPI
// is On). It does NOT play again on its own -- per the user's explicit
// choice, the stream stays stopped until the user presses Play, which then
// connects with the new values.

import { state } from './state';
import { initSunapiManager } from './device';
import { cancelPendingPlay } from './videoControl';
import { closeChannelGrid } from './channelGrid';

declare var RTSPOverWebSocketPlayState: any;

function isSunapiOn(): boolean {
  const checkbox = document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement | null;
  return checkbox !== null && checkbox.checked === true;
}

function isStreamActive(player: any): boolean {
  if (player.isplay === true) return true;
  return player.readyState === RTSPOverWebSocketPlayState.PAUSED;
}

/**
 * Applies `mutate` (the caller's own field/property writes) as a change of
 * connection target: Stop (if Playing/Paused) -> discard the stale
 * StreamPlayer -> mutate -> optional SUNAPI re-init. `reinitSunapi`: re-run
 * initSunapiManager() afterwards if SUNAPI is On (hostname/port/protocol/
 * channel/credentials); false for changes that don't affect the SUNAPI
 * session (profile, device type) or whose caller turns SUNAPI Off itself
 * (Discovery selection, FR-2.5). `sameDevice`: the channel grid (FR-5.5) stays
 * open; any other change closes it, so `mutate` has to ask for the selected
 * player itself.
 */
export function applyConnectionTargetChange(mutate: () => void, options: { reinitSunapi: boolean; sameDevice?: boolean }): void {
  if (options.sameDevice !== true) closeChannelGrid({ leaving: true });
  const player = state.getSelectedPlayer();
  if (player === null) {
    mutate();
    return;
  }

  // Decided before mutate(): the Discovery-selection mutate turns SUNAPI
  // Off itself (with reinitSunapi: false, so this is moot there).
  const reinit = options.reinitSunapi && isSunapiOn();

  // A Play still waiting for the previous target's SUNAPI chain.
  cancelPendingPlay();

  if (isStreamActive(player)) {
    try {
      player.stop();
    } catch (error) {
      console.error('applyConnectionTargetChange: stop failed:', error);
    }
  }

  // Cause 2 above: drop the StreamPlayer bound to the previous target's
  // sunapiClient/transportFactory. The old instance finishes its own
  // TEARDOWN independently (it owns its RtspClient/transport); its STOPPED
  // statechange still reaches this element and resets the buttons.
  if (player.player !== undefined && player.player !== null) {
    player.player = null;
  }

  mutate();

  if (reinit) {
    initSunapiManager();
  }
}
