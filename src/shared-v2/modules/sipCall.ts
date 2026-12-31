// SIP call support -- SRS FR-8. On a SIP-capable device, SunapiManager
// (rtsp-over-websocket) detects `Network/Support/SIP` during init() and, once
// true, polls `network.cgi?msubmenu=sipcall&action=check` every 0.5s,
// dispatching a `sipstatechange` CustomEvent (`{supportSIP, callState,
// testCallState}`) whenever either value actually changes. This module
// swaps the Talk mic icon out for a Call/Ringing/Refuse/Disconnect button
// group driven by that state machine, and hands off to the existing
// talk() RTSP path once a call is actually ringing.
//
// NOTE: `detectSipSupport()` itself does not dispatch an event -- only the
// polling loop does, and only on a CallState/TestCallState change. Since
// both start at 'Idle' by default, the very first poll after connecting to
// a SIP device produces no observable change and thus no event. So the
// initial supportSIP flip has to be read directly off
// `SunapiManager.supportSIP` right after `init()` resolves (see
// device.ts's initSunapiManager()), not solely inferred from the event --
// applySipSupport() is exported for exactly that call site, and the event
// listener below only needs to carry state changes from then on.
//
// FR-8.8: on firmware with the SUNAPI WebSocket DataStream's
// `get_sip_call_status` (extension only), sipCallStatusSocket.ts replaces that
// 0.5s polling with a 1s push subscription and feeds the same
// renderSipCallState() through applySipStatusFromSocket() below; polling is
// the fallback whenever the subscription isn't (or stops being) available.

import { showMessage } from './modals';
import { t } from '../../component/i18n/i18n';
import { state } from './state';
import { stopSipCallStatusSocket } from './sipCallStatusSocket';

declare var RTSPOverWebSocketPlayState: any;

type SipCallState = 'Idle' | 'Ringing' | 'Call' | 'None';
type SipTestCallState = 'Idle' | 'Trying' | 'Success' | 'Failure';

// RTSPOverWebSocket.ts's setAudioVolume() validates 0-5 inclusive -- this is
// that range's top end, not an arbitrary constant.
const MAX_AUDIO_VOLUME = 5;

let sipListenerAttached = false;
let sipUIVisible = false;
/** null: the connected device has not reported one yet. It goes on reporting the
 *  result of its last test call, which can be days old (issue #170). */
let lastTestCallState: SipTestCallState | null = null;
// Tracks whether this module itself started talk(true) (answerCall()) --
// so it's the one responsible for stopping it again, either from an
// explicit Disconnect click or from the call ending some other way (the
// remote side hanging up, CallState going Idle on its own on a later poll).
let talkActive = false;
// Only unmute+max-volume once per Call connection (the rising edge into
// 'Call'), not on every 500ms poll while it stays 'Call' -- otherwise a
// user muting or turning volume back down mid-call would get overridden
// again on the very next poll.
let wasInCall = false;

function setDisplay(id: string, visible: boolean): void {
  (document.getElementById(id) as HTMLElement).style.display = visible ? '' : 'none';
}

// #talk_toggle's own field wrapper -- hidden, not removed, so a later
// Connect to a non-SIP device can restore it via applySipSupport(false).
function talkField(): HTMLElement | null {
  const toggle = document.getElementById('talk_toggle');
  return toggle ? (toggle.closest('.field') as HTMLElement | null) : null;
}

export function renderSipCallState(callState: SipCallState, testCallState: SipTestCallState): void {
  const ringing = callState === 'Ringing' || testCallState === 'Trying';
  const inCall = callState === 'Call';

  // Requested directly by the user: ending the call (CallState leaving
  // 'Call') must also stop the RTSP talk() session -- not just SunapiManager's
  // own SIP signaling. Covers both an explicit Disconnect click (endCall()
  // below stops it immediately too, for responsiveness) and the call ending
  // on its own (the remote side hanging up), which only ever surfaces here,
  // via the next 500ms poll.
  if (!inCall) {
    stopTalkIfActive();
  } else if (!wasInCall) {
    // Requested directly by the user: once actually connected (CallState
    // === 'Call'), unmute and raise Volume to max -- a fresh call shouldn't
    // stay silent just because the page was muted/quiet beforehand.
    ensureAudioMaximizedForCall();
  }
  wasInCall = inCall;

  // Requested directly by the user with a screenshot: Call state shows
  // Disconnect only, not a separate "Called" badge alongside it -- an
  // earlier version (matching the user's own original spec text) showed
  // both; corrected live once the user actually saw it rendered.
  setDisplay('sip_call_start', !ringing && !inCall);
  setDisplay('sip_call_ringing', ringing);
  setDisplay('sip_call_refuse', ringing);
  setDisplay('sip_call_disconnect', inCall);

  // Only fire on the transition into Success/Failure, not every 500ms poll
  // that happens to still report it -- lastTestCallState tracks that.
  if (lastTestCallState !== null && testCallState !== lastTestCallState) {
    if (testCallState === 'Success') {
      showMessage(t('dialog.sipTestOk'));
    } else if (testCallState === 'Failure') {
      showMessage(t('dialog.sipTestFailed'));
    }
  }
  lastTestCallState = testCallState;
}

// Called directly from device.ts's initSunapiManager() once init() resolves
// (see this file's own header note on why the event alone isn't enough),
// and again from onSipStateChange() below on every subsequent poll.
export function applySipSupport(supportSIP: boolean): void {
  if (supportSIP === sipUIVisible) {
    return;
  }
  sipUIVisible = supportSIP;
  const field = talkField();
  if (field) {
    field.style.display = supportSIP ? 'none' : '';
  }
  setDisplay('sip_call_field', supportSIP);
  if (supportSIP) {
    lastTestCallState = null;
    wasInCall = false;
    // 하드코딩된 'Idle' 대신 SunapiManager가 마지막으로 본 상태로 그린다 --
    // 폴링은 manager 내부 `_callState`/`_testCallState`와 비교해서 "바뀐 경우에만"
    // sipstatechange를 보내는데, 이 두 값은 연결이 바뀌어도 초기화되지 않는다(private,
    // 리셋 API 없음). 화면만 'Idle'로 그리고 manager는 이전 값(예: 'Ringing')을 들고
    // 있으면, 새 장치가 같은 값을 보고하는 순간 이벤트가 안 와서 화면이 영영 안 바뀐다.
    const manager = state.getSunapiManager();
    renderSipCallState(manager.callState ?? 'Idle', manager.testCallState ?? 'Idle');
    lastTestCallState = null; // that was the device before, or none
  }
}

/** SUNAPI 연결이 끊긴/바뀌는 모든 경로(SUNAPI Off, 재연결 시작, init 실패)에서 호출 --
 *  사용자 직접 요청. 이전에는 SIP 버튼 영역도, SunapiManager의 0.5초 `action=check`
 *  폴링도 한 번 켜지면 어디서도 꺼지지 않아서, SUNAPI가 Off가 되거나 다른 장치로
 *  바꾼 뒤에도 이전 연결의 Call 버튼이 화면에 남아 있었다.
 *  `detectSipSupport(null)`은 공개 API로 `supportSIP=false` + `stopSipCallPolling()`을
 *  수행한다(private인 stopSipCallPolling()을 직접 부를 방법이 없음). 성공한 재연결은
 *  initSunapiManager()의 attributes.cgi 핸들러가 detectSipSupport(attributes)로 다시 켠다. */
export function resetSipCall(): void {
  stopTalkIfActive();
  // FR-8.8: the WSS status subscription is per-connection too.
  stopSipCallStatusSocket();
  try {
    state.getSunapiManager().detectSipSupport(null);
  } catch (error) {
    console.error(error);
  }
  applySipSupport(false);
}

/** FR-8.8: one status update from sipCallStatusSocket.ts's WSS subscription
 *  -- the push counterpart of onSipStateChange() below (already de-duplicated
 *  to changes only by the caller). supportSIP is necessarily true here: the
 *  socket is only opened after detectSipSupport() reported it. */
export function applySipStatusFromSocket(callState: SipCallState, testCallState: SipTestCallState): void {
  applySipSupport(true);
  renderSipCallState(callState, testCallState);
}

function onSipStateChange(evt: any): void {
  const detail = evt.detail as { supportSIP: boolean; callState: SipCallState; testCallState: SipTestCallState };
  // 진단용(192.168.44.40 조사): 장치가 'Idle'/'Ringing'/'Call'/'None' 밖의 CallState를
  // 보고하면 renderSipCallState()는 그냥 Call 버튼을 유지하므로, 실제 값을 콘솔에 남긴다.
  // 상태가 바뀔 때만 오는 이벤트라 로그 양은 적다.
  console.info('[sipCall] sipstatechange', JSON.stringify(detail));
  applySipSupport(detail.supportSIP);
  if (detail.supportSIP) {
    renderSipCallState(detail.callState, detail.testCallState);
  }
}

/** 실제 장치(192.168.44.40)에서 확인된 실패 응답 -- HTTP 200이지만 본문이
 *  `{"Response":"Fail","Error":{"Code":610,"Details":"Cannot Access Resource",
 *  "Reason":"Already in a call"}}`. SunapiManager.request()는 HTTP 200이면 본문
 *  내용과 상관없이 resolve하므로, 이전에는 StartVMS가 장치에서 거절돼도 화면에
 *  아무 표시가 없었다. 실패 본문이면 popup으로 Code/Reason을 보여준다. */
function reportSipControlFailure(command: string, response: any): void {
  if (response && response.Response === 'Fail') {
    const err = response.Error || {};
    const reason = err.Reason || err.Details || 'Unknown error';
    console.error('[sipCall] ' + command + ' failed', response);
    showMessage(t('dialog.sipCommandFailed', { command, code: err.Code ?? '-' }), String(reason));
  }
}

function sendSipControl(command: 'StartVMS' | 'StopVMS'): void {
  try {
    const manager = state.getSunapiManager();
    const promise = command === 'StartVMS' ? manager.startSipCall() : manager.stopSipCall();
    Promise.resolve(promise)
      .then((response: any) => {
        console.info('[sipCall] ' + command + ' response', JSON.stringify(response));
        reportSipControlFailure(command, response);
        // 진단용(192.168.44.40 조사): 장치 로그에는 action=check 응답 본문이 남지 않으므로,
        // StartVMS 직후 1초 동안 check 응답 원문을 콘솔에 남긴다. SunapiManager는 응답의
        // `CallState`가 바뀔 때만 이벤트를 보내기 때문에, 형태가 다르면 아무 흔적도 없다.
        if (command === 'StartVMS') {
          [300, 1000].forEach((delay) => {
            setTimeout(() => {
              Promise.resolve(manager.getSIPCallStatus())
                .then((raw: any) => console.info('[sipCall] action=check raw response (+' + delay + 'ms)', JSON.stringify(raw)))
                .catch((error: any) => console.error('[sipCall] action=check failed', error));
            }, delay);
          });
        }
      })
      .catch((error: any) => {
        console.error('[sipCall] ' + command + ' request failed', error);
      });
  } catch (error) {
    console.error(error);
  }
}

function startCall(): void {
  sendSipControl('StartVMS');
}

// Ringing icon click -- hands off to the existing, already-working talk()
// RTSP path directly, not the (now-hidden) #talk checkbox/changetalk(),
// which stays reserved for the non-SIP path.
function answerCall(): void {
  try {
    if (state.getSelectedPlayer().isplay) {
      state.getSelectedPlayer().talk(true);
      talkActive = true;
    }
  } catch (error) {
    console.error(error);
  }
}

// unmute()/the volume setter both dispatch 'changemute'/'changevolume' on
// the player element, which audio.ts's onchangemute()/onchangevolume()
// listeners (already wired in playerEvents.ts) pick up on their own to
// sync #mute_toggle/#volume/#getaudiovolume -- no direct UI update needed
// here.
function applyAudioMaxForCall(player: any): void {
  try {
    if (player.ismute === true) {
      player.unmute();
    }
    player.volume = MAX_AUDIO_VOLUME;
  } catch (error) {
    console.error(error);
  }
}

/** Real bug, reported directly by the user: calling this right on the
 *  CallState -> 'Call' transition raced `talk()`'s own reconnect
 *  (answerCall() above -> `open(null, audioOutStatus)` ->
 *  `close()`+`startStreaming()`, `@melchi45/rtsp-over-websocket`'s
 *  `StreamPlayer.ts`) -- `unmute()` landed, dispatching `changemute` and
 *  updating the UI switch, but the reconnect (already in flight, or
 *  starting moments later) tore the session down and rebuilt it, resetting
 *  `MediaRouter.ts`'s own `_mute` back to its `true` default underneath the
 *  UI, which never got told to re-sync. `player.isplay` reflects the
 *  player's *current* state (`getCurrentState() === 'Playing'`), so: if
 *  already playing, the reconnect has settled and it's safe to apply
 *  immediately; if not, wait for the next `'statechange'` `PLAYING` event
 *  (fired once a fresh decoder is up and media is actually flowing again --
 *  the same signal `onstatechange()`'s own PLAYING case already trusts for
 *  "reconnect settled", see videoControl.ts) instead of applying against a
 *  session that's about to be discarded. */
function ensureAudioMaximizedForCall(): void {
  try {
    const player = state.getSelectedPlayer();
    if (player.isplay) {
      applyAudioMaxForCall(player);
      return;
    }
    const handler = (evt: any): void => {
      if (evt?.detail?.state === RTSPOverWebSocketPlayState.PLAYING) {
        player.removeEventListener('statechange', handler);
        applyAudioMaxForCall(player);
      }
    };
    player.addEventListener('statechange', handler);
  } catch (error) {
    console.error(error);
  }
}

function stopTalkIfActive(): void {
  if (!talkActive) {
    return;
  }
  talkActive = false;
  try {
    if (state.getSelectedPlayer().isplay) {
      state.getSelectedPlayer().talk(false);
    }
  } catch (error) {
    console.error(error);
  }
}

// Same StopVMS wire command for both Refuse (while Ringing) and Disconnect
// (while Call) -- SunapiManager.stopSipCall() is intentionally one method.
// stopTalkIfActive() is a no-op for Refuse (talk() was never started before
// Ringing is answered) and stops it right away for Disconnect, instead of
// waiting for the next status poll to notice CallState left 'Call'.
function endCall(): void {
  stopTalkIfActive();
  sendSipControl('StopVMS');
}

export function setupSipCall(): void {
  document.getElementById('sip_call_start')!.addEventListener('click', startCall);
  document.getElementById('sip_call_ringing')!.addEventListener('click', answerCall);
  document.getElementById('sip_call_refuse')!.addEventListener('click', endCall);
  document.getElementById('sip_call_disconnect')!.addEventListener('click', endCall);

  // state.getSunapiManager() lazily creates one stable instance per page
  // session (see state.ts) -- safe to attach this listener once, here, at
  // page setup, well before any device is actually connected.
  if (!sipListenerAttached) {
    sipListenerAttached = true;
    state.getSunapiManager().addEventListener('sipstatechange', onSipStateChange);
  }
}
