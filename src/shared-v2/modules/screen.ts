// Screen -- SRS FR-11.

import { state } from './state';

/** FR-11.1: flips player .fullscreen -- bound to the checkbox's own
 *  'click' (not 'change'). v3.03: no longer also bound to the player's own
 *  'changefullscreen' event. That second binding toggled .fullscreen again
 *  on every enter/leave; harmless while the player's setter only stored a
 *  flag (it just made .fullscreen read false while fullscreen), but with
 *  rtsp-over-websocket REQ-PLY-149 the setter really enters/leaves, so the
 *  echo would leave fullscreen right after entering it. */
export function onchangefullscreen(): void {
  try {
    state.getSelectedPlayer().fullscreen = !state.getSelectedPlayer().fullscreen;
  } catch (error) {
    console.error(error);
  }
}

/** FR-11.1 v3.03: the player's 'changefullscreen' (it entered or left
 *  fullscreen, by any path: this checkbox, the player's context menu,
 *  Escape) only mirrors the state into #fullscreen. Only for the selected
 *  player; `event.target`, since the package never sets `currentTarget`. */
export function onPlayerFullscreenChange(event: Event): void {
  try {
    const player = event.target as { fullscreen?: boolean } | null;
    if (player === null || player !== state.getSelectedPlayer()) {
      return;
    }
    const detail = (event as CustomEvent<{ fullscreen?: boolean }>).detail;
    const checkbox = document.getElementById('fullscreen') as HTMLInputElement | null;
    if (checkbox !== null) {
      checkbox.checked = detail?.fullscreen ?? player.fullscreen === true;
    }
  } catch (error) {
    console.error(error);
  }
}

export function setupScreen(): void {
  document.getElementById('fullscreen')!.addEventListener('click', onchangefullscreen);
}
