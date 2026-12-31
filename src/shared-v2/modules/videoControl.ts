// Video Control -- SRS FR-6.

import { showError } from './modals';
import { t } from '../../component/i18n/i18n';
import { handleOnvifMetaForToast } from './onvifEventToast';
import { mountSwitch } from '../../component/switch/switch';
import { state } from './state';
import { appendLogPanelLine, beautifyXml, changedebug, changeonvif, fastJsonStringfy, scrollbottom } from './helpers';
import { updatePlaybackSunapiUIVisibility } from './playbackCalendar';
import { subscribePlayerEvent } from './playerEventHub';
import { closeChannelGrid, gridTransport } from './channelGrid';
// Circular with playback.ts (which imports onPlayerFrameRendered): safe, both
// sides only call the other's functions at run time, never at module load.
import { flushPendingTimestampReadout, getSelectionVersion } from './playback';

declare var AuthError: any;
declare var RTSPOverWebSocketBaseError: any;
declare var RTSPOverWebSocketPlayState: any;
declare var RTSPOverWebSocketPlayType: any;

/** FR-6.10/FR-6.11 v2.33: ground truth for whether the selected player's
 *  underlying `MediaRouter.player` (its canvas/video decoder instance)
 *  currently exists, sourced from the `'playerstatechange'` event
 *  (`onPlayerStateChange()` below) -- the one signal `@melchi45/rtsp-over-
 *  websocket` reports directly off that field going null <-> non-null,
 *  independent of readyState/statechange semantics. Defaults `true`
 *  because `#forward`/`#backward` start globally disabled (setupPlayback(),
 *  playback.ts) until the first real PLAYING/PAUSED/STEP statechange, by
 *  which point a genuine `play()` call has already created a player -- so
 *  there's no real window before the first `'playerstatechange'` event
 *  where this default could incorrectly permit a click through.
 *
 *  Every place that would enable `#forward`/`#backward` (the PLAYING/
 *  PAUSED/STEP cases in `onstatechange()` below) now goes through
 *  `updateStepButtonsEnabled()` instead of setting `.disabled` directly, so
 *  none of them can re-enable the buttons while this flag says the player
 *  is momentarily gone -- closing a race the click-time debounce in
 *  `forward()`/`backward()` alone couldn't: a step's own auto-`pause()` ack
 *  (PAUSED statechange) can arrive, and previously re-enabled the buttons,
 *  *while* an unrelated buffer-refill re-seek (triggered by an *earlier*
 *  step exhausting the local frame buffer) is still in flight and
 *  `MediaRouter.player` is still null -- a click landing in that specific
 *  window is exactly the `Cannot read properties of null (reading
 *  'backward')` crash reported live by the user, with a trace showing the
 *  disable/re-enable racing exactly as described. See MEMORY.md. */
let playerAvailable = true;

/** Shared by every `onstatechange()` case that would enable `#forward`/
 *  `#backward` -- see `playerAvailable`'s own comment above for why this
 *  needs to be the single choke point rather than each case setting
 *  `.disabled = false` directly. */
function updateStepButtonsEnabled(playType: unknown): void {
  const disabled = !(playerAvailable && playType === RTSPOverWebSocketPlayType.PLAYBACK);
  // Runs once per painted frame during playback (onPlayerFrameRendered());
  // only write when the state actually changes.
  for (const id of ['forward', 'backward']) {
    const button = document.getElementById(id) as HTMLButtonElement;
    if (button.disabled !== disabled) {
      button.disabled = disabled;
    }
  }
}

/** FR-6.10/FR-6.11 v2.34: called for `ontimestamp()`'s `'playback'` case
 *  (playback.ts) at most once per painted frame (FR-7.7 v2.94 coalescing) -- a frame actually being rendered
 *  is direct proof a live player instance exists, independent of whether
 *  the `'playerstatechange'` event that *should* say so has arrived/been
 *  processed yet. Added because a real player-teardown/recreate cycle
 *  (buffer-refill re-seek, resume-from-step, etc.) can hop through more
 *  than one `MediaRouter.player` reassignment in quick succession, and any
 *  ordering hiccup between those and the `'statechange'` events that also
 *  drive `updateStepButtonsEnabled()` could leave `#forward`/`#backward`
 *  stuck disabled even once video is visibly playing again. This is a
 *  correcting fallback, not the primary mechanism -- `onPlayerStateChange()`
 *  below still does the real work of disabling promptly; this only ever
 *  forces `playerAvailable` *back* to `true` when frames prove it should
 *  be. Reported directly by the user: buttons stayed disabled after video
 *  resumed. See MEMORY.md. */
export function onPlayerFrameRendered(playType: unknown): void {
  // Temporary diagnostic (2026-09-02): investigating a live report of
  // #forward/#backward staying disabled forever after a step. changedebug()
  // only writes to the #debug textarea (invisible unless that panel's
  // open), so this adds a real console.log to see the actual sequence.
  // console.log('[videoControl] onPlayerFrameRendered:', { playType, playerAvailable: true });
  playerAvailable = true;
  updateStepButtonsEnabled(playType);
}

/** FR-6.10/FR-6.11 v2.33, see `playerAvailable` above. */
export function onPlayerStateChange(evt: any): void {
  changedebug('onplayerstatechange: ' + fastJsonStringfy(evt.detail));
  console.log('[videoControl] onPlayerStateChange:', evt.detail);
  playerAvailable = evt.detail.available === true;
  if (!playerAvailable) {
    (document.getElementById('forward') as HTMLButtonElement).disabled = true;
    (document.getElementById('backward') as HTMLButtonElement).disabled = true;
  } else {
    try {
      const playType = (document.getElementById(evt.detail.elementId) as any).playType;
      updateStepButtonsEnabled(playType);
    } catch (error) {
      console.error(error);
    }
  }
}

/** FR-4.11 (v3.23): forgets a Play waiting for the SUNAPI chain. */
export function cancelPendingPlay(): void {
  if (!state.playAfterSunapiInit) return;
  state.playAfterSunapiInit = false;
  showNothingPlays();
}

function showNothingPlays(): void {
  (document.getElementById('play_button') as HTMLButtonElement).disabled = false;
  (document.getElementById('stop_button') as HTMLButtonElement).disabled = true;
}

/** FR-4.11 (v3.23): called by device.ts once the SUNAPI chain has settled. */
export function settlePendingPlay(succeeded: boolean): void {
  if (!succeeded) {
    cancelPendingPlay();
  } else if (state.playAfterSunapiInit) {
    state.playAfterSunapiInit = false;
    // Without a stream no statechange follows that would enable Play again.
    if (!play()) showNothingPlays();
  }
}

/** False when the player refused at once, so that no stream was started. */
export function play(): boolean {
  if (gridTransport('play')) return true; // FR-5.5: that channel's own login comes first
  // FR-4.11 (v3.23): the running chain ends by assigning player.sunapiClient,
  // and that setter stops and discards the element's StreamPlayer. A stream
  // started now would be cut off, with Stop enabled but nothing left for it
  // to stop. Wait for the chain; Stop cancels the wait.
  if (state.sunapiInitInFlight) {
    state.playAfterSunapiInit = true;
    (document.getElementById('play_button') as HTMLButtonElement).disabled = true;
    (document.getElementById('stop_button') as HTMLButtonElement).disabled = false;
    return true;
  }
  try {
    const player = state.getSelectedPlayer();
    if (player.device === 'camera') {
      // FR-6.9 v3.04: no startTime re-assignment before play() any more. The
      // v3.02 workaround covered rtsp-over-websocket issue #7 (late frames
      // after stop() refilled the resume position); fixed in 1.1.20
      // (REQ-PLY-150).
      player.play();
      return true;
    }
    // NVR path is fully commented out in the original -- no-op here too.
    // TODO (Milestone: NVR playback) -- selecting a device of type 'nvr' and
    // pressing Play currently does nothing by design. Implementing NVR live/
    // playback is deferred future work, not a bug: see docs/window-ui/SRS.md
    // FR-6.1's "TODO (Milestone: NVR playback)" note and its History row dated
    // 2026-12-14. Deferred because it needs a real NVR account to design and
    // verify against (the lab XRN-series NVRs are reachable over HTTPS but no
    // working credentials were available when this was recorded).
  } catch (error: any) {
    changedebug('play error: ' + fastJsonStringfy(error));
    if (error instanceof AuthError) {
      showError(error.errorCode, error.message);
    } else if (error instanceof RTSPOverWebSocketBaseError) {
      showError(error.errorCode, error.message);
    }
  }
  return false;
}

/** Runs `action` once the selected player is STOPPED: at once if it already
 *  is, otherwise after stopping it and receiving its STOPPED statechange (so
 *  onstatechange()'s STOPPED handling -- e.g. Playback's resume position --
 *  runs first), with a 5 s fallback if that event never arrives. A newer
 *  request replaces a pending one. Used by Go Live (FR-7.9) and I Frame Only
 *  (FR-6.4), whose RTSP URL parameter only applies to a new play(). */
let pendingAfterStop: (() => void) | null = null;

/** FR-6.9 (v3.02): the session that is playing, captured at its first
 *  PLAYING and cleared at STOPPED: the play type it actually ran with and
 *  the Selected Time version (playback.ts getSelectionVersion()) at that
 *  point. The STOPPED branch used to read the element's *current* playType,
 *  so stopping a Live stream after the switch to Playback wrote the Live
 *  position into startTime, and it also overwrote a Selected Time picked
 *  while the stop was in flight. */
// `hasEnd` (FR-7.6 v3.11): the session was started with an end time, so a
// seek past it goes nowhere -- a double-click restarts instead.
let playingSession: { playType: unknown; selectionVersion: number; hasEnd: boolean } | null = null;
let afterStopFallbackTimer: ReturnType<typeof setTimeout> | null = null;

function isPlayerActive(): boolean {
  let readyState: unknown;
  try {
    readyState = state.getSelectedPlayer()?.readyState;
  } catch {
    readyState = undefined;
  }
  return readyState !== undefined && readyState !== RTSPOverWebSocketPlayState.STOPPED;
}

function runPendingAfterStop(): void {
  const action = pendingAfterStop;
  pendingAfterStop = null;
  if (afterStopFallbackTimer !== null) {
    clearTimeout(afterStopFallbackTimer);
    afterStopFallbackTimer = null;
  }
  action?.();
}

export function runAfterStop(action: () => void): void {
  if (!isPlayerActive()) {
    action();
    return;
  }
  pendingAfterStop = action;
  if (afterStopFallbackTimer !== null) {
    clearTimeout(afterStopFallbackTimer);
  }
  afterStopFallbackTimer = setTimeout(runPendingAfterStop, 5000);
  onStopClick();
}

function onStateChangeForPendingAction(evt: any): void {
  if (pendingAfterStop !== null && evt?.target === state.getSelectedPlayer() && evt?.detail?.readyState === RTSPOverWebSocketPlayState.STOPPED) {
    runPendingAfterStop();
  }
}

/** Presses Play only when #play_button is enabled, i.e. the session can play. */
function playIfReady(): void {
  if (!(document.getElementById('play_button') as HTMLButtonElement).disabled) {
    play();
  }
}

/** FR-7.9 (v2.91): "Go Live" -- leave Playback and play the live stream. The
 *  switch to Live happens after the stop, so the Playback-only STOPPED
 *  handling still sees playType PLAYBACK. */
export function goLive(): void {
  runAfterStop(() => {
    const liveRadio = document.getElementById('live_radio') as HTMLInputElement | null;
    if (liveRadio !== null && !liveRadio.checked) {
      liveRadio.click();
    }
    playIfReady();
  });
}

/** FR-6.4 v2.92: I Frame Only. The player's `iframe` becomes the RTSP URL's
 *  `iframe` parameter at the next play() (rtsp-over-websocket >= the fix that
 *  made `iframe = false` actually turn it off), so a running session is
 *  restarted -- Playback resumes from its last position via the STOPPED
 *  handler. Previously #iframe shared onchangeframedrop() and did nothing. */
export function onchangeiframe(): void {
  try {
    const player = state.getSelectedPlayer();
    const enabled = (document.getElementById('iframe') as HTMLInputElement).checked;
    player.iframe = enabled;
    if (isPlayerActive()) {
      runAfterStop(playIfReady);
    }
  } catch (error) {
    console.error(error);
  }
}

/** FR-7.6 (v3.11): whether the running session can seek anywhere in the
 *  recording -- false while stopped/paused, and for a session started with an
 *  end time (Selected Time from an item always has one). */
export function canSeekInSession(): boolean {
  try {
    const player = state.getSelectedPlayer();
    return player?.readyState === RTSPOverWebSocketPlayState.PLAYING && playingSession !== null && !playingSession.hasEnd;
  } catch {
    return false;
  }
}

/** FR-7.6 (v3.11): plays the current Selected Time from the start: stops a
 *  running or paused session first (runAfterStop), then presses Play. The
 *  caller has already picked a new Selected Time, so the STOPPED handler keeps
 *  it instead of resuming from the last position (FR-6.9). */
export function restartPlayback(): void {
  runAfterStop(playIfReady);
}

export function onStopClick(): void {
  if (state.playAfterSunapiInit) {
    cancelPendingPlay();
    if (!isPlayerActive()) return;
  }
  if (gridTransport('stop')) return;
  try {
    state.getSelectedPlayer().stop();
  } catch (error) {
    console.error('stop error:', error);
  }
}

export function pause(): void {
  try {
    state.getSelectedPlayer().pause();
  } catch (error) {
    console.error('pause error:', error);
  }
}

export function resume(): void {
  try {
    state.getSelectedPlayer().resume();
  } catch (error) {
    console.error('resume error:', error);
  }
}

/** FR-6.11: previously a "Known dead control" (no listener at all, see
 *  docs/window-ui/SRS.md) -- `@melchi45/rtsp-over-websocket` already
 *  implements real frame-level stepping (`RTSPOverWebSocket.ts`'s
 *  `forward()`/`backward()`, backed by the canvas renderer's
 *  `StepBufferList`), it was just never wired to these buttons. Works
 *  independent of Pause/Resume -- both methods only require `playType ===
 *  PLAYBACK` (checked internally), not a particular `readyState` -- and each
 *  step's resulting `timestamp` event updates `#timestamp_date`/
 *  `#timestamp_time` via the existing `ontimestamp()` pipeline
 *  (playback.ts), which is what FR-6.9's resume-from-stop-point logic reads
 *  on the next Stop -> Play. Requested directly by the user.
 *
 *  v2.32: both buttons are now disabled immediately after a successful call
 *  (not on a thrown error -- that means no request was actually sent, e.g.
 *  wrong playType, and nothing would ever come back to re-enable them) --
 *  found live via a console trace showing a focused button's held-key
 *  auto-repeat (or rapid re-clicking) firing dozens of overlapping
 *  `forward()`/`backward()` calls per second. `MediaRouter.ts`'s step state
 *  (`stepFlag`/`stepCmd`/`stepStatus`) is a single shared machine, not
 *  per-direction, so a `backward()` landing mid-`forward()`-step doesn't
 *  queue -- it stomps `stepCmd`, corrupting which direction the in-flight
 *  step resolves as; either button is disabled by either click. Re-enabled
 *  by `onstatechange()`'s STEP case (this step actually completed) and its
 *  existing PLAYING case (covers the FR-6.10 v2.31 player-teardown path,
 *  where no STEP ever fires for the stalled step -- the next PLAYING once a
 *  new decoder is recreated is what recovers there too). */
export function forward(): void {
  try {
    state.getSelectedPlayer().forward();
    (document.getElementById('forward') as HTMLButtonElement).disabled = true;
    (document.getElementById('backward') as HTMLButtonElement).disabled = true;
  } catch (error) {
    console.error('forward error:', error);
  }
}

/** FR-6.11, see forward() above. */
export function backward(): void {
  try {
    state.getSelectedPlayer().backward();
    (document.getElementById('forward') as HTMLButtonElement).disabled = true;
    (document.getElementById('backward') as HTMLButtonElement).disabled = true;
  } catch (error) {
    console.error('backward error:', error);
  }
}

/** FR-6.2. */
export function capture(): void {
  try {
    let filename = (document.getElementById('backup_filename') as HTMLInputElement).value;
    if (!filename || /^\s*$/.test(filename)) {
      filename = new Date().toISOString().replace(/-/g, '');
    }
    state.getSelectedPlayer().filename = filename;
    state.getSelectedPlayer().capture(filename);
  } catch (error) {
    console.error(error);
  }
}

export function capture2(): void {
  try {
    state.getSelectedPlayer().filename = null;
    state.getSelectedPlayer().capture();
  } catch (error) {
    console.error(error);
  }
}

export function oncapture(captureEvt: any): void {
  changedebug('onresize: ' + fastJsonStringfy(captureEvt.detail));
  const image = document.getElementById('capture') as HTMLImageElement;
  image.src = URL.createObjectURL(captureEvt.detail.blob);
  (window as any).capture();
}

/** FR-6.3. */
export function onchangeplaytype(): void {
  try {
    const checkedPlayType = document.querySelector('input[type="radio"][name="play_type"]:checked') as HTMLInputElement | null;
    const playtype = checkedPlayType ? checkedPlayType.value : undefined;

    if (playtype && playtype === 'playback') {
      closeChannelGrid(); // FR-5.5: the grid is Live only
      const applyPlayback = (): void => {
        // The switch may have been undone while the stop was in flight.
        const stillPlayback = (document.querySelector('input[type="radio"][name="play_type"]:checked') as HTMLInputElement | null)?.value === 'playback';
        if (!stillPlayback) {
          return;
        }
        state.getSelectedPlayer().playType = RTSPOverWebSocketPlayType.PLAYBACK;
        state.getSelectedPlayer().overlappedId = 0;
      };
      // FR-6.3 (v3.02): a Live stream still running (Connect starts one) is
      // stopped first, the reverse of Go Live: otherwise it kept playing
      // under the Playback UI, the player stayed PLAYING, and Selected Time
      // picks and Play did not apply. playType changes only after STOPPED,
      // so the STOPPED handling still sees the Live session.
      if (isPlayerActive() && state.getSelectedPlayer().playType !== RTSPOverWebSocketPlayType.PLAYBACK) {
        runAfterStop(applyPlayback);
      } else {
        applyPlayback();
      }
    } else {
      state.getSelectedPlayer().playType = RTSPOverWebSocketPlayType.LIVE;
    }
    // FR-7.8 (src/shared-v2/-only): #playback_control's own show/hide is
    // now owned by this, since it also decides between that panel and
    // #playback_control_calendar based on SUNAPI state.
    updatePlaybackSunapiUIVisibility();
  } catch (error) {
    console.error(error);
  }
}

/** FR-6.4: #framedrop. The original also bound #iframe to this handler (its
 *  own onchangeiframeonly() is never wired); since v2.92 #iframe has its own
 *  onchangeiframe() above. */
export function onchangeframedrop(): void {
  try {
    state.getSelectedPlayer().framedrop = (document.getElementById('framedrop') as HTMLInputElement).checked;
  } catch (error) {
    console.error(error);
  }
}

export function onchangeminimap(): void {
  try {
    state.getSelectedPlayer().minimap = (document.getElementById('minimap') as HTMLInputElement).checked;
  } catch (error) {
    console.error(error);
  }
}

export function onchangebestshot(): void {
  try {
    state.getSelectedPlayer().bestshot = (document.getElementById('bestshot') as HTMLInputElement).checked;
  } catch (error) {
    console.error(error);
  }
}

export function setrenderertype(): void {
  try {
    state.getSelectedPlayer().type = (document.getElementById('renderer_type') as HTMLSelectElement).value;
  } catch (error) {
    console.error(error);
  }
}

/** `<rtsp-over-websocket>`'s `audioEncoderMode` property (`'auto'`/`'wasm'`/`'webcodecs'` --
 *  selects the G.711/G.726-to-AAC transcoding implementation, see that package's
 *  `docs/player/05-video-player-rendering.md`) mirrors `setrenderertype()`'s own shape exactly,
 *  including its live-update behavior: the underlying element's property setter forwards the
 *  change to an already-running session immediately (not just the next connect), so this needs
 *  no extra "is a session currently playing" branch here either. */
export function setaudioencodermode(): void {
  try {
    state.getSelectedPlayer().audioEncoderMode = (document.getElementById('audio_encoder_mode') as HTMLSelectElement).value;
  } catch (error) {
    console.error(error);
  }
}

/** FR-6.13: `#bestshotfileter` / `#use_bestshotfilter`, previously two
 *  "Known dead controls" (the select stayed `disabled` forever, no listener
 *  on either), wired to the player's already-implemented bestshot filter --
 *  the same pattern as FR-6.11's `#forward`/`#backward` (a real method that
 *  existed in `@melchi45/rtsp-over-websocket` all along, never called from
 *  either UI tree). `<rtsp-over-websocket>` observes a `bestshotfilter`
 *  attribute whose `attributeChangedCallback` forwards to the player's
 *  `setBestshotFilter()` (and dispatches `changebestshotfilter`); that method
 *  lower-cases and matches the string forms `person`/`face`/`facerecognition`/
 *  `vehicle`/`licenseplate` -- exactly the `#bestshotfileter` <option> values
 *  (Person/Face/FaceRecognition/Vehicle/LicensePlate). We set it via the
 *  ATTRIBUTE rather than the public `bestshotfilter` property setter on
 *  purpose: that setter takes a numeric enum index (0..4) and the enum isn't
 *  exposed as a global to this tree, whereas the attribute path takes the
 *  select's own string value directly. Setting it forwards to a running
 *  session immediately, same live-update shape as `setrenderertype()`/
 *  `setaudioencodermode()` above. See `docs/window-ui/DESIGN.md`'s FR-6.13
 *  entry; this is a `src/shared-v2/`-only wire-up (`src/shared/` leaves both
 *  dead, same as it does `#forward`/`#backward`/`#talk`). */
export function setbestshotfilter(): void {
  try {
    const select = document.getElementById('bestshotfileter') as HTMLSelectElement;
    state.getSelectedPlayer().setAttribute('bestshotfilter', select.value);
  } catch (error) {
    console.error(error);
  }
}

/** `#use_bestshotfilter` gate for FR-6.13: checked enables the
 *  `#bestshotfileter` select and applies its current value; unchecked
 *  disables it and clears the filter (`removeAttribute` ->
 *  `setBestshotFilter(null)` -> no filter), so the player isn't left filtering
 *  bestshots by a selection the user has since turned off. */
export function onchangeusebestshotfilter(): void {
  try {
    const enabled = (document.getElementById('use_bestshotfilter') as HTMLInputElement).checked;
    const select = document.getElementById('bestshotfileter') as HTMLSelectElement;
    select.disabled = !enabled;
    const player = state.getSelectedPlayer();
    if (enabled) {
      player.setAttribute('bestshotfilter', select.value);
    } else {
      player.removeAttribute('bestshotfilter');
    }
  } catch (error) {
    console.error(error);
  }
}

function removeTimestampReadout(): void {
  ['timestamp_date', 'timestamp_time', 'timestamp_readout'].forEach((id) => document.getElementById(id)?.remove());
}

/** FR-5.5: another player was selected. Shows that player's state; nothing is
 *  sent to a player, and what waited for the previous one is dropped. */
export function syncVideoControls(): void {
  const player = state.getSelectedPlayer();
  pendingAfterStop = null;
  if (afterStopFallbackTimer !== null) clearTimeout(afterStopFallbackTimer);
  afterStopFallbackTimer = null;
  playingSession = null;
  flushPendingTimestampReadout();
  removeTimestampReadout();
  const { PLAYING, PAUSED, STOPPED } = RTSPOverWebSocketPlayState;
  const readyState = player.readyState;
  const disable = (id: string, disabled: boolean): void => { (document.getElementById(id) as HTMLButtonElement).disabled = disabled; };
  disable('play_button', readyState !== STOPPED);
  disable('stop_button', readyState === STOPPED);
  disable('pause_button', readyState !== PLAYING);
  disable('resume_button', readyState !== PAUSED);
  ['capture_button', 'capture2_button', 'minimap'].forEach((id) => disable(id, readyState === STOPPED));
  disable('talk', readyState !== PLAYING || player.playType !== RTSPOverWebSocketPlayType.LIVE);
}

/** FR-6.9: the master button-state machine.
 *
 *  Deviation from the original (documented, not reproduced -- see
 *  docs/window-ui/DESIGN.md): the STOPPED branch's #timestamp_date/
 *  #timestamp_time .remove() calls are guarded here for existence first.
 *  The original calls .remove() unconditionally, which throws
 *  (`Cannot read properties of null`) and aborts the rest of the STOPPED
 *  branch -- including every button-state reset after it -- on any stop
 *  that happens before a 'live'-mode timestamp was ever injected (see
 *  playback.ts's ontimestamp). That's a real, high-impact bug (it can
 *  leave Play/Stop/Pause/Resume stuck disabled), not a narrow edge case
 *  like the NVR dateInfo deviation, so it is not reproduced here. */
export function onstatechange(evt: any): void {
  changedebug('onstatechange: ' + fastJsonStringfy(evt.detail));

  switch (evt.detail.readyState) {
    case RTSPOverWebSocketPlayState.PLAYING: {
      if (playingSession === null) {
        const element = document.getElementById(evt.detail.elementId) as any;
        playingSession = {
          playType: element?.playType,
          selectionVersion: getSelectionVersion(),
          hasEnd: element?.endTime !== null && element?.endTime !== undefined && element?.endTime !== '',
        };
      }
      (document.getElementById('play_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('stop_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('pause_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('resume_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('capture_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('capture2_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('minimap') as HTMLInputElement).disabled = false;

      try {
        const el = document.getElementById(evt.detail.elementId) as any;
        if (el.playType !== RTSPOverWebSocketPlayType.BACKUP && el.ismute) {
          (document.getElementById('unmute') as HTMLButtonElement).disabled = false;
        }
      } catch (error) {
        console.error(error);
      }

      const playTypePlaying = (document.getElementById(evt.detail.elementId) as any).playType;
      // Talk (audioOut) is Live-only, independent of mute state -- requested
      // directly by the user: Off at page load, Enabled only once Live mode
      // is actually Playing, Disabled again for Playback (turning it On
      // there would call talk()'s audioOut path, a full RTSP reconnect --
      // see RTSPOverWebSocket.ts's open(null, audioOutStatus), meant for
      // Live 2-way audio). Previously this was tied to onchangemute()'s
      // mute/unmute status instead, which is unrelated -- Mute/Unmute
      // itself never reconnects (audioIn is local-only, see MediaRouter.ts's
      // controlAudioPlayer()).
      (document.getElementById('talk') as HTMLInputElement).disabled = playTypePlaying !== RTSPOverWebSocketPlayType.LIVE;
      updateStepButtonsEnabled(playTypePlaying);
      if (playTypePlaying === RTSPOverWebSocketPlayType.PLAYBACK) {
        (document.getElementById('speed') as HTMLSelectElement).disabled = false;
      }
      break;
    }
    case RTSPOverWebSocketPlayState.STOPPED: {
      // FR-7.7 v2.94: apply a still-queued frame first, so the position read
      // below is the last one and nothing re-creates the readout afterwards.
      flushPendingTimestampReadout();
      // Read before removing below -- #timestamp_date/#timestamp_time hold
      // the last actually-played position (updateTimestampReadout(),
      // playback.ts), which is what a subsequent plain Play should resume
      // from instead of restarting at the original Selected Time/timeline
      // pick's own start. Requested directly by the user.
      const lastTimestampDate = (document.getElementById('timestamp_date') as HTMLInputElement | null)?.value;
      const lastTimestampTime = (document.getElementById('timestamp_time') as HTMLInputElement | null)?.value;
      removeTimestampReadout();
      // FR-14: ontimestamp() (playback.ts) stops firing once playback
      // isn't PLAYING, so nothing else would ever clear its timeline
      // marker on stop -- without this it stays frozen at the last
      // position shown before the stop.
      state.eventTimeline?.setCustomTime(null);
      // FR-6.9: a stopped player's startTime/endTime are stale once
      // playback has actually ended. `endTime` is always cleared --
      // resuming should play forward from the stop point rather than stay
      // bound to whatever range was originally searched for. `startTime`
      // resumes from the last actually-played position
      // (lastTimestampDate/lastTimestampTime above) when one exists,
      // falling back to `null` (a fresh Play requires a new Selected
      // Time/timeline pick) otherwise -- e.g. stopped before any timestamp
      // event ever arrived. Requested directly by the user.
      //
      // Only meaningful for Playback -- Live never sets these fields in the
      // first place, so there is nothing stale to reset. Guarded (both the
      // playType check and the try/catch) for the same reason this
      // function's own doc comment above already guards the
      // #timestamp_date/#timestamp_time .remove() calls: any throw here
      // would abort every button-state reset below it, same class of bug
      // (found live, real regression -- `player.startTime = null` used to
      // throw unconditionally in `@melchi45/rtsp-over-websocket`, since
      // fixed there to accept `null` like `endTime` already did, but this
      // is cheap, correct insurance against the next one).
      // FR-6.9 (v3.02): only for a session that really was Playback, and only
      // if the user has not picked a new Selected Time since it started.
      const session = playingSession;
      playingSession = null;
      const sessionPlayType = session !== null ? session.playType : (document.getElementById(evt.detail.elementId) as any)?.playType;
      const pickedSinceStart = session !== null && getSelectionVersion() !== session.selectionVersion;
      if (sessionPlayType === RTSPOverWebSocketPlayType.PLAYBACK && !pickedSinceStart) {
        try {
          // Naive (no trailing 'Z') -- #timestamp_date/#timestamp_time hold
          // local-wall-clock digits (updateTimestampReadout() populates them
          // from the player's GMT-shifted `local` timestamp field, see
          // playback.ts), not UTC. rtsp-over-websocket's setter now
          // GMT-converts a naive string itself (see that repo's MEMORY.md);
          // appending 'Z' here would instead have it wrongly trusted as
          // literal UTC.
          state.getSelectedPlayer().startTime = lastTimestampDate && lastTimestampTime ? `${lastTimestampDate}T${lastTimestampTime}` : null;
          state.getSelectedPlayer().endTime = null;
        } catch (error) {
          console.error('onstatechange STOPPED: resetting startTime/endTime failed:', error);
        }
      }

      (document.getElementById('play_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('stop_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('pause_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('resume_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('capture_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('capture2_button') as HTMLButtonElement).disabled = true;

      (document.getElementById('unmute') as HTMLButtonElement).disabled = true;
      (document.getElementById('mute') as HTMLButtonElement).disabled = true;
      (document.getElementById('volume') as HTMLSelectElement).disabled = true;
      (document.getElementById('getaudiovolume') as HTMLInputElement).disabled = true;
      (document.getElementById('talk') as HTMLInputElement).disabled = true;

      (document.getElementById('minimap') as HTMLInputElement).disabled = true;
      (document.getElementById('unmute') as HTMLButtonElement).disabled = false;

      if ((document.getElementById(evt.detail.elementId) as any).playType === RTSPOverWebSocketPlayType.PLAYBACK) {
        (document.getElementById('forward') as HTMLButtonElement).disabled = false;
        (document.getElementById('backward') as HTMLButtonElement).disabled = false;
        (document.getElementById('speed') as HTMLSelectElement).disabled = true;
      }

      if ((document.getElementById('reconnect') as HTMLInputElement).checked === true) {
        if (state.sunapiInitInFlight) {
          play(); // waits for the chain (FR-4.11 v3.23)
        } else if (!gridTransport('play')) {
          state.getSelectedPlayer().play();
        }
      }
      break;
    }
    case RTSPOverWebSocketPlayState.PAUSED: {
      // FR-7.7 v2.94: a queued frame must not redraw the marker cleared below.
      flushPendingTimestampReadout();
      // FR-14: same reasoning as the STOPPED branch above -- paused also
      // isn't PLAYING, so ontimestamp() has already stopped updating the
      // marker by the time this fires.
      state.eventTimeline?.setCustomTime(null);
      (document.getElementById('play_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('stop_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('pause_button') as HTMLButtonElement).disabled = true;
      (document.getElementById('resume_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('capture_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('capture2_button') as HTMLButtonElement).disabled = false;

      const playTypePaused = (document.getElementById(evt.detail.elementId) as any).playType;
      updateStepButtonsEnabled(playTypePaused);
      if (playTypePaused === RTSPOverWebSocketPlayType.PLAYBACK) {
        (document.getElementById('speed') as HTMLSelectElement).disabled = true;
      }
      break;
    }
    case RTSPOverWebSocketPlayState.STEP: {
      // Temporary diagnostic (2026-09-02): investigating a live report of
      // #forward/#backward staying disabled forever -- if this never logs,
      // the step is getting stuck before ever completing (see
      // MediaRouter.ts's/StepBufferList.ts's matching diagnostics).
      console.log('[videoControl] onstatechange STEP fired');
      (document.getElementById('resume_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('capture_button') as HTMLButtonElement).disabled = false;
      (document.getElementById('capture2_button') as HTMLButtonElement).disabled = false;
      // v2.32: this step actually completed -- re-enable the debounce disable
      // forward()/backward() (above) applied when it was kicked off. v2.33:
      // routed through updateStepButtonsEnabled() like the other cases, so
      // this doesn't override a concurrent playerAvailable === false (a
      // buffer-refill re-seek from an *earlier* step, still in flight).
      updateStepButtonsEnabled((document.getElementById(evt.detail.elementId) as any).playType);
      break;
    }
  }
}

/** FR-6.10. */
export function onError(error: any): void {
  if (state.useDebug) {
    // Same capped append path as changedebug() (FR-12.7) -- this used to be
    // the one raw `el.value = el.value + ...` left outside it.
    const el = document.getElementById('debug') as HTMLTextAreaElement;
    appendLogPanelLine(el, 'onerror: ' + (typeof error === 'object' ? fastJsonStringfy(error.detail) : error));
    scrollbottom();
  }

  // Real report from the user: an RTSP 503 (device refuses the connection --
  // e.g. every Overlapped Playback ID slot already in use) used to only ever
  // reach the Debug Information panel, which is collapsed by default and
  // easy to miss -- surfaced now via the same popup() modal every other
  // player-reported error already uses (play()'s AuthError/
  // RTSPOverWebSocketBaseError catch above), with the same markup, so a
  // connection failure is visible even with Debug Information collapsed/off.
  // `@melchi45/rtsp-over-websocket`'s RtspClient.ts reports RTSP 503
  // specifically as errorCode 0x0201 (513 decimal) -- see that repo's
  // RtspClient.ts's `ResponseCode === 503` branch.
  if (typeof error === 'object' && error.detail && error.detail.error === 513) {
    showError(error.detail.error, error.detail.message);
  }
}

export function onmeta(evt: any): void {
  // FR-12.9: ONVIF event popups. Runs before (and independently of) the
  // panel logging below -- changeonvif() is gated on the panel's "Use"
  // checkbox, the popups are not.
  // `target`: the player package never sets `currentTarget`.
  const player = evt.target as any;
  handleOnvifMetaForToast(evt.detail?.xml, player?.id ?? '', String(player?.hostname ?? ''));
  if (typeof evt.detail.xml === 'string') {
    const xml = state.onvifBeautify ? beautifyXml(evt.detail.xml) : evt.detail.xml;
    changeonvif('onmeta: ' + xml);
  } else {
    changeonvif('onmeta: ' + fastJsonStringfy(evt.detail.json));
  }
}

export function onClose(message: any): void {
  changedebug('onclose: ' + fastJsonStringfy(message.detail));
}

/** FR-6.11 follow-up: `@melchi45/rtsp-over-websocket`'s MediaRouter can tear
 *  down its internal decoder (close()+null) on RTP packet loss during video
 *  playback (MediaRouter.ts's onWaiting(), gated on supportCovertAndOff) --
 *  independent of this element's own Play/Pause readyState, which is what
 *  onstatechange() below actually reads to enable/disable buttons. Without
 *  this, forward/backward stay clickable during that gap and crash
 *  (`Cannot read properties of null (reading 'forward')` in MediaRouter.ts).
 *  `waiting.detail.playerClosed` (added alongside this fix) flags that gap;
 *  disabling here needs no matching re-enable because the next 'statechange'
 *  PLAYING event (fired once a new frame recreates the decoder) already
 *  re-enables both buttons for PLAYBACK, per onstatechange()'s PLAYING case. */
/** FR-6.10. v2.31 added a `waiting.detail.playerClosed`-gated disable of
 *  `#forward`/`#backward` here; v2.33 removed it again as redundant, not a
 *  revert -- `playerClosed` and `onPlayerStateChange()`'s `'playerstatechange'`
 *  event are now both sourced from the exact same `MediaRouter.player`
 *  setter call (`onWaiting()`'s covert-mode teardown does `this.player =
 *  null`, which fires both), so `onPlayerStateChange()` already covers this
 *  case -- and, unlike this removed special-case, also correctly keeps the
 *  buttons disabled through any later PAUSED/PLAYING/STEP statechange that
 *  arrives before the player actually comes back. See MEMORY.md. */
export function onWaiting(waiting: any): void {
  changedebug('onwaiting: ' + fastJsonStringfy(waiting.detail));
}

export function onstatistics(_statistics: any): void {
  // No-op -- the original's body is fully commented out. See SRS FR-6.10.
}

export function onResize(resize: any): void {
  changedebug('onresize: ' + fastJsonStringfy(resize.detail));
  if (typeof resize.detail !== 'undefined') {
    if (typeof resize.detail.width !== 'undefined' && resize.detail.width !== null &&
        typeof resize.detail.height !== 'undefined' && resize.detail.height !== null) {
      const element = document.getElementById(resize.detail.elementId)!;
      element.setAttribute('width', resize.detail.width);
      element.setAttribute('height', resize.detail.height);
      // FR-2.6 (src/shared-v2/-only, split-layout.css): the element itself
      // no longer stretches to fill #video-panel -- it's sized by
      // `aspect-ratio` instead, so its box matches the real video instead of
      // a generic 16:9 placeholder once the actual resolution is known.
      element.style.aspectRatio = `${resize.detail.width} / ${resize.detail.height}`;
      // FR-2.8: row mode fits the video into #video-panel's height too, which
      // needs the ratio as a number in CSS (split-layout.css's .video rule).
      const ratio = Number(resize.detail.width) / Number(resize.detail.height);
      if (Number.isFinite(ratio) && ratio > 0) {
        (element.closest('.video') as HTMLElement | null)?.style.setProperty('--video-aspect', String(ratio));
      }
    }
  }
}

export function setupVideoControl(): void {
  // FR-15's original startup block (window.ts ~L380-414) -- initial
  // disabled/checked state before any statechange event has fired.
  (document.getElementById('capture_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('capture2_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('minimap') as HTMLInputElement).disabled = true;
  (document.getElementById('minimap') as HTMLInputElement).checked = false;
  // FR-6.13: #bestshotfileter starts disabled and #use_bestshotfilter
  // unchecked (filter off by default); the gate (onchangeusebestshotfilter)
  // enables the select and applies the filter when the user turns it on.
  // No longer a "Known dead control" -- see setbestshotfilter() above.
  (document.getElementById('use_bestshotfilter') as HTMLInputElement).checked = false;
  (document.getElementById('bestshotfileter') as HTMLSelectElement).disabled = true;
  (document.getElementById('reconnect') as HTMLInputElement).checked = false;
  (document.getElementById('bestshot') as HTMLInputElement).checked = false;

  document.getElementById('play_button')!.addEventListener('click', () => { if (!gridTransport('play', true)) play(); });
  document.getElementById('stop_button')!.addEventListener('click', () => { if (!gridTransport('stop', true)) onStopClick(); });
  document.getElementById('pause_button')!.addEventListener('click', () => { if (!gridTransport('pause', true)) pause(); });
  document.getElementById('resume_button')!.addEventListener('click', () => { if (!gridTransport('resume', true)) resume(); });
  document.getElementById('forward')!.addEventListener('click', forward);
  document.getElementById('backward')!.addEventListener('click', backward);
  document.getElementById('go_live')!.addEventListener('click', goLive);
  subscribePlayerEvent('statechange', onStateChangeForPendingAction);
  document.getElementById('capture_button')!.addEventListener('click', capture);
  document.getElementById('capture2_button')!.addEventListener('click', capture2);
  (document.getElementById('play_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('stop_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('pause_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('resume_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('capture_button') as HTMLButtonElement).disabled = true;
  (document.getElementById('capture2_button') as HTMLButtonElement).disabled = true;

  document.querySelectorAll('input[type="radio"][name="play_type"]').forEach((el) => {
    el.addEventListener('change', onchangeplaytype);
  });
  mountSwitch({
    containerId: 'play_type_toggle',
    variant: 'segmented',
    options: [{ value: 'live', label: t('player.live') }, { value: 'playback', label: t('player.playback') }],
  });

  document.getElementById('minimap')!.addEventListener('change', onchangeminimap);
  document.getElementById('framedrop')!.addEventListener('change', onchangeframedrop);
  document.getElementById('iframe')!.addEventListener('change', onchangeiframe);
  document.getElementById('bestshot')!.addEventListener('change', onchangebestshot);
  document.getElementById('renderer_type')!.addEventListener('change', setrenderertype);
  document.getElementById('audio_encoder_mode')!.addEventListener('change', setaudioencodermode);
  document.getElementById('use_bestshotfilter')!.addEventListener('change', onchangeusebestshotfilter);
  document.getElementById('bestshotfileter')!.addEventListener('change', setbestshotfilter);
}
