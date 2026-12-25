// Control panel > Device -- SRS FR-4, including the full initSunapiManager()
// chain (docs/control-panel-data-binding.md §3 is the full narrative spec;
// this is the direct implementation). Also FR-4.6/4.7/4.9 (timezone, HTTP/
// HTTPS switch, is_android).

import { mountSwitch } from '../../component/switch/switch';
import { NativeSunapiClient } from '../../shared/scripts/nativeSunapiClient';
import { createNativeTransportFactory } from '../../shared/scripts/nativeWebSocketTransport';
import { state } from './state';
import { changedebug, checkUserAccount, applySearchByUTCTimeCapability, fastJsonStringfy } from './helpers';
import { populateChannelSelect, renderVideoProfileInfo, setChannelWidgetMode, setProfileWidgetMode } from './videoProfile';
import { updatePlaybackSunapiUIVisibility, refreshRuleSelectForChannelChange, resetPlaybackSearchStateForChannelChange, fetchDeviceLanguage } from './playbackCalendar';
import { applySipSupport, resetSipCall } from './sipCall';
import { startSipCallStatusSocket } from './sipCallStatusSocket';
import { applyFisheyeSupport, resetFisheyeDewarp } from './fisheyeDewarp';
import { applyConnectionTargetChange } from './connectionChange';
import { noteSunapiInitStarted, noteSunapiInitSucceeded, noteSunapiInitFailed, noteSunapiOff } from './connectionPanel';
import { clearSearchCache } from './searchCache';

declare var IS_EXTENSION: boolean;
declare var SunapiError: any;
declare var RTSPOverWebSocketBaseError: any;
declare var AuthError: any;
declare var XmlParser: any;

// docs/player/10-onvif-metadata-overlay.md REQ-PLY-119/120 (Temperature
// context-menu group) -- attributes.cgi's per-channel capability flags,
// confirmed live against a real TNM-C2712TDR, both under the same
// <group name="Eventsource"><category name="Support">
//   <channel number="N"><attribute name="BoxTemperatureDetection" type="bool" .../>
//   <channel number="N"><attribute name="TemperatureDifference" type="bool" .../>
const EVENTSOURCE_SUPPORT_GROUP = 'Eventsource/Support/';

/** Mirrors `SunapiManager.detectSipSupport()`'s own dual-shape handling
 *  (`attributes` is either the raw XML string or an already-parsed JSON
 *  object -- see that method's doc comment for why both exist), but this
 *  capability is per-*channel*, not device-wide, so it needs `channelIndex`
 *  (0-based, matching attributes.cgi's own `channel number="N"`) too.
 *  Shared by `detectTemperatureDetectionSupport()`/
 *  `detectTemperatureDifferenceSupport()` below -- both flags live under the
 *  same `Eventsource/Support` group/category, differing only in attribute
 *  name.
 *
 *  The XML branch is confirmed against a real device (see the comment
 *  above), via the same `XmlParser` class `SunapiManager` itself uses
 *  internally (`window.XmlParser`, exposed by `legacy-globals-bridge.js`
 *  specifically for this). The JSON-object branch is an **unverified
 *  guess** -- no existing code in this repo documents attributes.cgi's
 *  per-channel JSON shape at all (see `SunapiManager.ts`'s own
 *  `detectSipSupport()` comment on the analogous, device-wide-only, gap);
 *  adjust the candidate lookup here if a real JSON-firmware device proves
 *  it wrong. */
function detectEventsourceSupportFlag(attributes: unknown, attributeName: string, channelIndex: number): boolean {
  if (typeof attributes === 'string') {
    const perChannel = new XmlParser().parseAttributeSectionByChannel(attributes, EVENTSOURCE_SUPPORT_GROUP + attributeName);
    return perChannel[channelIndex] === true;
  }
  if (typeof attributes === 'object' && attributes !== null) {
    const record = attributes as Record<string, any>;
    const candidate =
      record?.Eventsource?.Support?.Channel?.[channelIndex]?.[attributeName] ??
      record?.Channel?.[channelIndex]?.Eventsource?.Support?.[attributeName];
    return candidate === true || candidate === 'True' || candidate === 'true';
  }
  return false;
}

function detectTemperatureDetectionSupport(attributes: unknown, channelIndex: number): boolean {
  return detectEventsourceSupportFlag(attributes, 'BoxTemperatureDetection', channelIndex);
}

function detectTemperatureDifferenceSupport(attributes: unknown, channelIndex: number): boolean {
  return detectEventsourceSupportFlag(attributes, 'TemperatureDifference', channelIndex);
}

// Early Fire Detection context-menu group (REQ-PLY-121/124, requested directly
// by the user) -- same Eventsource/Support/<N> shape as
// BoxTemperatureDetection/TemperatureDifference above:
//   <channel number="N"><attribute name="EarlyFireDetection" type="bool" .../>
function detectEarlyFireDetectionSupport(attributes: unknown, channelIndex: number): boolean {
  return detectEventsourceSupportFlag(attributes, 'EarlyFireDetection', channelIndex);
}

// REQ-PLY-136 ("Motion Detection" row, rtsp-over-websocket's Onvif Event
// group), requested directly by the user with the exact attribute given:
//   <channel number="N"><attribute name="VA.MotionDetection" type="bool" value="True" .../>
// Same `Eventsource/Support/<N>` shape as BoxTemperatureDetection/
// TemperatureDifference/EarlyFireDetection above -- confirmed by the player
// library's own `AttributeService.ts` (rtsp-over-websocket's
// src/player/network/http/AttributeService.ts), which independently looks up
// the identical `'Eventsource/Support/VA.MotionDetection'` path (a separate,
// more general attributes.cgi parser not otherwise wired into this file's own
// capability detection).
function detectMotionDetectionSupport(attributes: unknown, channelIndex: number): boolean {
  return detectEventsourceSupportFlag(attributes, 'VA.MotionDetection', channelIndex);
}

// REQ-PLY-138 (rtsp-over-websocket's `motionDetectionRoiType` property),
// requested directly by the user with the exact attribute given:
//   <attribute name="ROIType" type="enum" value="Polygon" accesslevel="admin"/>
// Confirmed live at `Eventsource/Support/ROIType` by the player library's own
// `AttributeService.ts` (`mAttributes.ROIType = xmlParser.parseAttributeSection(
// response.data, 'Eventsource/Support/ROIType')`) -- unlike
// `detectEventsourceSupportFlag()`'s own flags above, this is device-wide
// (`parseAttributeSection`, no per-channel `Channel[]` array/`channelIndex`
// param), matching how `attributes.cgi`'s sibling `Eventsource/Limit/MaxROI`
// (the max point count a `"Polygon"`-mode ROI can have -- `8` on the device
// the user's own capture came from) is also device-wide there. Per explicit
// user answer, anything other than exactly `"Polygon"` (including the
// attribute being absent entirely, e.g. an older device predating this
// capability) MUST be treated as `"Rectangle"` -- a Rectangle-mode ROI's
// `Coordinates` is exactly two points (`[topLeft, bottomRight]`), not an
// arbitrary polygon.
function detectRoiType(attributes: unknown): 'Rectangle' | 'Polygon' {
  if (typeof attributes === 'string') {
    const result = new XmlParser().parseAttributeSection(attributes, EVENTSOURCE_SUPPORT_GROUP + 'ROIType');
    return Array.isArray(result) && result[0] === 'Polygon' ? 'Polygon' : 'Rectangle';
  }
  if (typeof attributes === 'object' && attributes !== null) {
    // Unverified guess, same "no existing code documents attributes.cgi's
    // JSON shape" gap `detectEventsourceSupportFlag()`'s own JSON branch
    // already flags -- adjust if a real JSON-firmware device proves it
    // wrong. Device-wide, so no `Channel?.[channelIndex]` indexing here.
    const record = attributes as Record<string, any>;
    const candidate = record?.Eventsource?.Support?.ROIType;
    const value = Array.isArray(candidate) ? candidate[0] : candidate;
    return value === 'Polygon' ? 'Polygon' : 'Rectangle';
  }
  return 'Rectangle';
}

export function setdevicetype(): void {
  try {
    // FR-4.11: stops a Playing/Paused stream first; Play again to apply.
    applyConnectionTargetChange(() => {
      state.getSelectedPlayer().device = (document.getElementById('device_type') as HTMLSelectElement).value;
    }, { reinitSunapi: false });
  } catch (error) {
    console.error(error);
  }
}

export function changehostname(this: HTMLInputElement): void {
  try {
    // FR-4.11: stop a Playing/Paused stream, discard the stale session and
    // re-init SUNAPI if On. The user presses Play again to connect.
    const value = this.value;
    applyConnectionTargetChange(() => {
      state.getSelectedPlayer().hostname = value;
    }, { reinitSunapi: true });
  } catch (error) {
    console.error(error);
  }
}

export function changeport(this: HTMLInputElement): void {
  try {
    // FR-4.11 -- same as changehostname().
    const value = this.value;
    applyConnectionTargetChange(() => {
      const player = state.getSelectedPlayer();
      player.port = value;
      // The player also sets its own `https` from the port (443 or not),
      // without an event. The HTTP/HTTPS switch is what the user chose.
      const https = (document.getElementById('https_radio') as HTMLInputElement).checked;
      if (Boolean(player.https) !== https) player.https = https;
    }, { reinitSunapi: true });
  } catch (error) {
    console.error(error);
  }
}

/** FR-4.3: writes player .channel, re-renders the profile panel from
 *  cache immediately, then re-fetches if SUNAPI is on. FR-7.8's own
 *  channel-change handlers (Rule dropdown refresh, and -- while Play Type
 *  is Playback -- resetting/re-fetching every piece of channel-scoped
 *  Playback search state, see resetPlaybackSearchStateForChannelChange()'s
 *  own doc comment) are unconditional here, same as `refreshRuleSelectForChannelChange()`
 *  always was: each callee gates itself on its own precondition (Play
 *  Type, panel visibility) rather than this caller checking first. */
export function changechannel(this: HTMLInputElement): void {
  try {
    // FR-4.11 -- same as changehostname().
    const value = this.value;
    applyConnectionTargetChange(() => {
      state.getSelectedPlayer().channel = value;
      renderVideoProfileInfo();
    }, { reinitSunapi: true });
    refreshRuleSelectForChannelChange();
    resetPlaybackSearchStateForChannelChange();
  } catch (error) {
    console.error(error);
  }
}

/** FR-4.4. */
export function changeprofile(this: HTMLInputElement): void {
  try {
    // FR-4.11: no SUNAPI re-init (same device/channel), but a Playing/
    // Paused stream is stopped so the next Play uses the new profile.
    const value = this.value;
    applyConnectionTargetChange(() => {
      if (!isNaN(parseInt(value, 10))) {
        state.getSelectedPlayer().profile = null;
        state.getSelectedPlayer().profile_number = value;
      } else {
        state.getSelectedPlayer().profile_number = null;
        state.getSelectedPlayer().profile = value;
      }
    }, { reinitSunapi: false });
  } catch (error) {
    console.error(error);
  }
}

/** FR-4.7: two independent handlers on the same HTTP/HTTPS radios,
 *  preserved as separate functions to match the original exactly. */
function changehttptype(): void {
  try {
    const checkedHttpType = document.querySelector('input[type="radio"][name="http_type"]:checked') as HTMLInputElement | null;
    // FR-4.11 -- same as changehostname(). onchangehttptype() (registered
    // after this one) writes player.https right after, well before the
    // user's next Play.
    applyConnectionTargetChange(() => {
      (document.getElementById('port') as HTMLInputElement).value = checkedHttpType && checkedHttpType.value === 'https' ? '443' : '80';
      state.getSelectedPlayer().port = (document.getElementById('port') as HTMLInputElement).value;
    }, { reinitSunapi: true });
  } catch (error) {
    console.error(error);
  }
}

function onchangehttptype(): void {
  try {
    const checkedHttpType = document.querySelector('input[type="radio"][name="http_type"]:checked') as HTMLInputElement | null;
    const httptype = checkedHttpType ? checkedHttpType.value : undefined;
    state.getSelectedPlayer().https = httptype === 'https';
  } catch (error) {
    console.error(error);
  }
}

/** Player's own 'changeprotocol' event -- syncs the radio .checked directly,
 *  bypassing changehttptype()/onchangehttptype() (same pattern as
 *  applyDiscoveredDeviceSelection).
 *
 *  Outside the extension, FR-4.10 locks these radios to
 *  `document.location.protocol` -- skipped here too (the primary fix for
 *  the reported "toggle flips on device select" bug is in
 *  playerEvents.ts's onchangeport(), which is what was actually causing
 *  this event to fire with the wrong value in the first place; this is
 *  defense-in-depth for any other path that ends up dispatching
 *  'changeprotocol'). */
export function onchangeprotocol(event: any): void {
  try {
    if (!IS_EXTENSION) {
      return;
    }
    (document.getElementById('https_radio') as HTMLInputElement).checked = !!event.detail.https;
    (document.getElementById('http_radio') as HTMLInputElement).checked = !event.detail.https;
} catch (error) {
    console.error(error);
  }
}

/** FR-4.6. */
export function changeusegmt(): void {
  try {
    if ((document.getElementById('use_gmt') as HTMLInputElement).checked) {
      (document.getElementById('timezone') as HTMLInputElement).disabled = false;
      // Real bug fix (reported directly by the user, with an exact repro and
      // console trace): a <select>'s `.value` is always a string --
      // `@melchi45/rtsp-over-websocket`'s `set GMT()` used to silently accept
      // one (its range check's `<`/`>` coerced it), but now rejects any
      // non-number up front (see that repo's own comment on the setter).
      // `parseFloat()` matches this codebase's existing GMT-string-parsing
      // convention (e.g. the SUNAPI dateInfo auto-detect branch below).
      state.getSelectedPlayer().GMT = parseFloat((document.getElementById('timezone') as HTMLInputElement).value);
    } else {
      (document.getElementById('timezone') as HTMLInputElement).disabled = true;
      state.getSelectedPlayer().GMT = null;
    }
  } catch (error) {
    console.error(error);
  }
}

export function changetimezone(): void {
  try {
    // Same string-vs-number fix as changeusegmt() above.
    state.getSelectedPlayer().GMT = parseFloat((document.getElementById('timezone') as HTMLInputElement).value);
  } catch (error) {
    console.error(error);
  }
}

export function onchangetimezone(timezone: any): void {
  try {
    (document.getElementById('timezone') as HTMLInputElement).value = timezone.detail.timezone;
    (document.getElementById('timezone') as HTMLInputElement).disabled = false;
    (document.getElementById('use_gmt') as HTMLInputElement).checked = true;
  } catch (error) {
    console.error(error);
  }
}

export function onchangeandroid(): void {
  state.getSelectedPlayer().android = (document.getElementById('is_android') as HTMLInputElement).checked;
}

/** FR-4.11: ends an initSunapiManager() chain -- runs the one queued
 *  re-run if a change arrived mid-chain. */
function settleSunapiInit(): void {
  state.sunapiInitInFlight = false;
  if (state.sunapiInitRerunRequested) {
    state.sunapiInitRerunRequested = false;
    // Only ever queued by a caller that saw SUNAPI On. A failed chain has
    // just turned the checkbox Off -- but it failed against the OLD target
    // the queued change replaced, so restore it and re-run regardless.
    (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = true;
    initSunapiManager();
    return;
  }
}

/** FR-4.5: the full SUNAPI bootstrap chain. */
export function initSunapiManager(): void {
  if (state.getSelectedPlayer() === null) {
    return;
  }
  // DEVIATION (see state.ts's own comment on sunapiInitInFlight): skip if
  // a chain is already running instead of starting a redundant, fully
  // concurrent second one -- the original has no such guard.
  if (state.sunapiInitInFlight) {
    // FR-4.11: don't silently drop a request that arrives mid-chain -- the
    // running chain was started against the PREVIOUS hostname/port/
    // credentials, so a change made now (e.g. editing #hostname while the
    // ~6-7-round-trip chain is still running) used to leave SUNAPI bound to
    // the old device. Queue exactly one re-run for when it settles.
    state.sunapiInitRerunRequested = true;
    return;
  }
  state.sunapiInitInFlight = true;
  noteSunapiInitStarted(); // FR-4.12.1 status line
  // FR-7.8.8: a (re)connection may be to another device or with other
  // credentials -- cached recording searches no longer apply.
  clearSearchCache();
  const generation = state.sunapiInitGeneration;
  // Turned Off while this chain was running (and not turned back On, which
  // would have queued a re-run): leave SUNAPI Off.
  const cancelled = () => generation !== state.sunapiInitGeneration && !state.sunapiInitRerunRequested;
  try {
    checkUserAccount();
    let videoChannels: any[] = [];

    const player = state.getSelectedPlayer();
    // REQ-PLY-125 (rtsp-over-websocket) follow-up, reported directly by the
    // user: every reconnect path (changehostname/changeport/changehttptype/
    // changechannel, plus on_change_use_sunapi_client()'s own On branch) ends
    // up here, and each one discards `state.device`/re-inits `state
    // .getSunapiManager()` against a possibly different device/channel --
    // without this, a 1s `action=check` poll left running from the
    // *previous* connection's Early Fire Detection Show toggle would keep
    // hitting whatever channel it was started for, stale or not, since
    // nothing about `init()` itself stops it. Stopping it unconditionally
    // here (before the new connection's own `attributes.cgi`/capability
    // re-detection even runs) guarantees a fresh connection never inherits a
    // leftover poll; the Show toggle itself (still visually reset to Off by
    // this same call) starts a new one cleanly if turned back on against the
    // new connection. Idempotent -- see `stopEarlyFireDetection()`'s own doc
    // comment.
    player.stopEarlyFireDetection();
    // FR-8.7: 같은 이유로 이전 연결의 SIP 폴링/버튼도 여기서 먼저 정리한다 --
    // 새 연결이 SIP를 지원하면 아래 attributes.cgi 핸들러가 다시 켠다.
    resetSipCall();
    resetFisheyeDewarp();
    state.device.user = state.device.username = (document.getElementById('username') as HTMLInputElement).value;
    state.device.password = (document.getElementById('password') as HTMLInputElement).value;
    state.device.deviceType = player.device;

    if (state.device.deviceType === 'camera') {
      state.device.cameraIp = player.hostname;
      state.device.hostname = '';
    } else {
      state.device.hostname = player.hostname;
      state.device.cameraIp = '';
    }

    state.device.port = (document.getElementById('port') as HTMLInputElement).value as any;

    const checkedHttpType = document.querySelector('input[type="radio"][name="http_type"]:checked') as HTMLInputElement | null;
    const httptype = checkedHttpType ? checkedHttpType.value : undefined;
    state.device.protocol = httptype === 'https' ? 'https' : 'http';

    if (state.nativeSunapiClient !== null) {
      state.nativeSunapiClient.close();
      state.nativeSunapiClient = null;
    }
    const useNativeTlsProxyEl = document.getElementById('use_native_tls_proxy_checkbox') as HTMLInputElement | null;
    const useNativeTlsProxy = IS_EXTENSION && useNativeTlsProxyEl !== null && useNativeTlsProxyEl.checked;
    let initPromise: Promise<any>;
    if (useNativeTlsProxy) {
      state.nativeSunapiClient = new NativeSunapiClient(state.device as any);
      state.getSunapiManager().attach(state.nativeSunapiClient);
      initPromise = state.nativeSunapiClient.initDevice(state.device as any);
    } else {
      initPromise = state.getSunapiManager().init(state.device);
    }

    player.transportFactory = useNativeTlsProxy ? createNativeTransportFactory() : undefined;

    initPromise
      .then((attributes: any) => {
        const initialized = typeof attributes.Initialized === 'string' ? JSON.parse(attributes.Initialized) : attributes.Initialized;
        if (initialized === false) {
          (window as any).popup('<div><h4>Device is not initialize</h4></div>');
        }

        changedebug('onattributes: ' + fastJsonStringfy(attributes));

        if (attributes) {
          player.sunapiClient = state.getSunapiManager().getSunapiClient();

          // FR-8.x: real bug, found live against a SIP-capable device with
          // an untrusted TLS cert (the useNativeTlsProxy branch above) --
          // SunapiManager.init() runs detectSipSupport() internally against
          // its own attributes.cgi response, but init() itself is never
          // called on that branch (NativeSunapiClient.initDevice() replaces
          // it -- see that file's own comment on why), so detectSipSupport()
          // never ran and SIP call support silently never activated, with no
          // error anywhere since nothing ever tried the sipcall endpoint.
          // Calling it explicitly here with this same already-resolved
          // `attributes` covers that branch; on the plain init() branch it's
          // a harmless idempotent re-run of what init() already did
          // internally (identical `attributes`, same detection logic).
          state.getSunapiManager().detectSipSupport(attributes);
          // This just syncs the UI's initial visibility from the getter
          // detectSipSupport() above just set -- see sipCall.ts's own header
          // note on why this can't wait for the 'sipstatechange' event alone.
          applySipSupport(state.getSunapiManager().supportSIP === true);
          // FR-8.8: try the SUNAPI WebSocket DataStream push subscription in
          // place of the 0.5s action=check polling (extension only; polling
          // stays on until the subscription is confirmed, and comes back if
          // it drops).
          if (state.getSunapiManager().supportSIP === true) {
            startSipCallStatusSocket();
          }

          // FR-6.14 (2): Image/Support/FisheyeLens 모델이면 렌즈 정보를 조회해 플레이어(fisheye)에 넘긴다 -> 우클릭 메뉴에 Dewarp.
          applyFisheyeSupport(attributes);
          state.deviceInformation.attributes = attributes;
          (document.getElementById('is_android') as HTMLInputElement).checked = state.deviceInformation.attributes.IsAndroid;
          player.android = state.deviceInformation.attributes.IsAndroid;
          // REQ-PLY-119/120: Temperature context-menu group, gated on the
          // *connected* channel's own capability -- channel is 1-based in
          // this UI (#channel/`<rtsp-over-websocket channel="1">`), 0-based
          // in attributes.cgi's own `channel number="N"` -- and, confirmed
          // live, also 0-based for eventsources.cgi's own `Channel=` query
          // param below (not the 1-based UI value), so the same
          // `connectedChannelIndex` serves both.
          const connectedChannelIndex = Math.max(0, Number(player.channel) - 1);
          player.temperatureDetection = detectTemperatureDetectionSupport(attributes, connectedChannelIndex);
          // "Difference" row -- a second, independent capability on the same
          // Temperature group (see RTSPOverWebSocket.ts's own
          // `temperatureGroupElement` field comment for why the group and
          // its two rows are gated separately). Requested directly by the
          // user. Unlike Coordinate (whose data arrives entirely over the
          // metadata track), Difference also needs its rule catalog
          // (`RuleName` -> `ThresholdTemperature`) fetched once via SUNAPI
          // REST before any live event can be resolved to a threshold value
          // -- fired here as a background fetch (not awaited/chained into
          // the rest of this promise chain, same "fire and forget" shape as
          // fetchDeviceLanguage() below) since the Temperature group's own
          // visibility and the Coordinate row don't need to wait for it.
          player.temperatureDifference = detectTemperatureDifferenceSupport(attributes, connectedChannelIndex);
          if (player.temperatureDifference) {
            state
              .getSunapiManager()
              .getTemperatureDifferenceRules(connectedChannelIndex)
              .then((rules: any) => {
                player.temperatureDifferenceRules = rules;
              })
              .catch((error: any) => {
                console.error('getTemperatureDifferenceRules', error);
              });
          }
          // REQ-PLY-134/135: the "Temperature" row's own ROI catalog + live
          // `Enable` flag, requested directly by the user with a real device
          // capture as proof -- unlike `temperatureDetection`/
          // `temperatureDifference` above (both plain `attributes.cgi`
          // capability flags), `Enable` isn't in `attributes.cgi` at all, so
          // it needs an actual SUNAPI fetch of its own. Gated on
          // `player.temperatureDetection` (no point fetching Box Temperature
          // Detection's own runtime config on a channel that doesn't support
          // the feature at all), same eager "fire and forget" shape as
          // Temperature Difference's own rule-catalog fetch just above --
          // the new "Temperature" row's visibility doesn't need to wait for
          // this to resolve, `RTSPOverWebSocket.applyTemperatureMenuState()`
          // just keeps the row hidden until `temperatureRoiEnable` arrives.
          if (player.temperatureDetection) {
            state
              .getSunapiManager()
              .getBoxTemperatureDetectionConfig(connectedChannelIndex)
              .then((config: any) => {
                player.temperatureRoiEnable = config?.enable ?? false;
                player.temperatureRois = config?.rois ?? [];
              })
              .catch((error: any) => {
                console.error('getBoxTemperatureDetectionConfig', error);
              });
          }
          // REQ-PLY-121: "Onvif Event" context-menu group (Smoke + Early
          // Fire Detection rows), requested directly by the user -- unlike
          // Temperature Difference above, the rule catalog itself is only
          // fetched once the "Early Fire Detection" Show/Hide toggle is
          // turned on (see earlyFireDetection.ts's own header comment), not
          // eagerly here; this only sets the capability flag that decides
          // whether the context menu shows the group at all.
          player.earlyFireDetection = detectEarlyFireDetectionSupport(attributes, connectedChannelIndex);
          // REQ-PLY-136: "Motion Detection" row (Onvif Event group),
          // requested directly by the user with real attributes.cgi/
          // eventsources.cgi captures as proof. Unlike Temperature's
          // "Enable" flag (fetched from the ROI endpoint itself), this
          // endpoint's response carries no such flag -- `attributes.cgi`'s
          // `VA.MotionDetection` is the row's only gate, so the ROI catalog
          // fetch below is unconditional once that capability is true (no
          // separate `motionDetectionEnable`-style property needed).
          player.motionDetection = detectMotionDetectionSupport(attributes, connectedChannelIndex);
          // REQ-PLY-138: device-wide, independent of `motionDetection`
          // itself (the ROI shape convention isn't per-channel) -- set
          // unconditionally, not just inside the `if` below, so it's already
          // correct by the time any ROI catalog resolves.
          player.motionDetectionRoiType = detectRoiType(attributes);
          if (player.motionDetection) {
            state
              .getSunapiManager()
              .getMotionDetectionConfig(connectedChannelIndex)
              .then((config: any) => {
                player.motionDetectionRois = config?.rois ?? [];
              })
              .catch((error: any) => {
                console.error('getMotionDetectionConfig', error);
              });
          }
          applySearchByUTCTimeCapability(attributes, changeusegmt);
          // FR-7.8.1 v2: fired here, only once attributes.cgi's 200 OK is in
          // hand, not synchronously alongside init() from
          // on_change_use_sunapi_client() -- see this function's own history:
          // firing concurrently with attributes.cgi hit the same vendored
          // SunapiClient digest-auth race documented in playbackCalendar.ts's
          // runMonthSearch() (shared, unscoped `authCount`; whichever 401 is
          // processed second gives up instead of retrying with credentials),
          // reported against a real device as both attributes.cgi and
          // system.cgi?msubmenu=deviceinfo coming back 401 together.
          fetchDeviceLanguage();
          return state.getSunapiManager().getVideoSource();
        } else {
          (window as any).popup('<div><h4>Device attributes not ready.</h4></div>');
          throw new Error('Device attributes not ready');
        }
      })
      .then((VideoSource: any) => {
        if (typeof VideoSource !== 'undefined') {
          videoChannels = VideoSource;
          return state.getSunapiManager().getVideoProfilePolicyAll();
        } else {
          (window as any).popup('<div><h4>Video Source is not defined.</h4></div>');
        }
      })
      .then((videoProfilePolicies: any) => {
        if (typeof videoProfilePolicies !== 'undefined') {
          videoProfilePolicies.forEach((policy: any) => {
            videoChannels[policy.Channel].ProfilePolicy = policy;
          });
          return state.getSunapiManager().getVideoProfile();
        } else {
          (window as any).popup('<div><h4>Video Profile policy is not defined.</h4></div>');
        }
      })
      .then((videoProfile: any) => {
        if (typeof videoProfile !== 'undefined') {
          videoProfile.forEach((profile: any) => {
            videoChannels[profile.Channel].Profile = profile;
          });
          state.deviceInformation.channels = videoChannels;
          populateChannelSelect();
        }
        return state.getSunapiManager().getTimezoneInfo();
      })
      .then((timezoneList: any) => {
        if (typeof timezoneList !== 'undefined') {
          state.deviceInformation.timezoneList = timezoneList;
        } else {
          (window as any).popup('<div><h4>timezone list infomation can not get.</h4></div>');
        }
        return state.getSunapiManager().getDateInfo();
      })
      .then((dateInfo: any) => {
        // Deviation from the original (documented, not a bug to
        // reproduce): uses getSelectedPlayer().device here, not the
        // original's stray forEach-loop-scoped `element` variable -- see
        // docs/window-ui/DESIGN.md's "Deviations from legacy behavior".
        if (typeof dateInfo.TimeZoneIndex !== 'undefined' && player.device === 'camera') {
          state.deviceInformation.dateInfo = dateInfo;
          state.deviceInformation.timezone = state.deviceInformation.timezoneList.TimeZones[dateInfo.TimeZoneIndex];
          const dateArray = state.deviceInformation.timezone.TimeZone.match(/\(([A-Za-z\s].*)\)/)[1];
          const tmpTimezone = dateArray.replace('GMT', '');

          if (!(document.getElementById('use_gmt') as HTMLInputElement).checked) {
            (document.getElementById('use_gmt') as HTMLInputElement).checked = true;
            (document.getElementById('timezone') as HTMLInputElement).disabled = false;
          }

          if (tmpTimezone.indexOf(':') !== -1) {
            // DEVIATION from the original (DESIGN.md): the original
            // unconditionally added a flat 0.5 for any non-zero minute part,
            // which is wrong both for negative offsets (adding brings the
            // magnitude *down*, e.g. GMT-03:30 became -2.5 instead of -3.5)
            // and for 45-minute zones like GMT+05:45 (Kathmandu), which
            // collapsed to the same 5.5 as a 30-minute zone. Computed here
            // as an actual minutes/60 ratio applied in the offset's own
            // sign direction instead.
            const isNegative = tmpTimezone.trim().startsWith('-');
            const timezoneHourPart = Math.abs(parseInt(tmpTimezone.split(':')[0]));
            const timezoneMinute = parseInt(tmpTimezone.split(':')[1]);
            const magnitude = timezoneHourPart + timezoneMinute / 60;
            const timezoneHour: number = isNegative ? -magnitude : magnitude;
            player.GMT = timezoneHour;
            (document.getElementById('timezone') as HTMLInputElement).value = String(timezoneHour);
          }
        } else if (player.device === 'nvr') {
          state.deviceInformation.dateInfo = dateInfo;
        } else {
          (window as any).popup('<div><h4>dateInfo infomation can not get.</h4></div>');
        }
      })
      .then(() => {
        if (cancelled()) {
          // The steps above may have rebuilt the channel/profile widgets
          // after the Off branch reset them -- apply the Off state again.
          applySunapiOffState();
          settleSunapiInit();
          return;
        }
        player.sunapiClient = state.getSunapiManager().getSunapiClient();

        if (player.isplay !== true) {
          (document.getElementById('play_button') as HTMLButtonElement).disabled = false;
          (document.getElementById('stop_button') as HTMLButtonElement).disabled = true;
          (document.getElementById('pause_button') as HTMLButtonElement).disabled = true;
          (document.getElementById('resume_button') as HTMLButtonElement).disabled = true;
        } else {
          (document.getElementById('play_button') as HTMLButtonElement).disabled = true;
          (document.getElementById('stop_button') as HTMLButtonElement).disabled = false;
          (document.getElementById('pause_button') as HTMLButtonElement).disabled = false;
          (document.getElementById('resume_button') as HTMLButtonElement).disabled = false;

          (document.getElementById('getaudiovolume') as HTMLInputElement).value = player.volume;
          (document.getElementById('volume') as HTMLInputElement).value = player.volume;
        }

        (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = true;
        // FR-4.12.1: unless a queued re-run is about to replace this result.
        if (!state.sunapiInitRerunRequested) {
          noteSunapiInitSucceeded();
        }
        settleSunapiInit();
      })
      .catch((error: any) => {
        console.error('error', error);
        if (cancelled()) {
          // The user already turned SUNAPI Off; no error popup for a
          // connection they abandoned.
          applySunapiOffState();
          settleSunapiInit();
          return;
        }
        // FR-8.7: init 실패는 아래에서 SUNAPI 체크박스를 Off로 되돌리므로, SIP
        // 폴링/버튼도 같이 정리해서 "SUNAPI Off인데 Call 버튼만 남는" 상태를 막는다.
        resetSipCall();
        resetFisheyeDewarp();
        if (error instanceof SunapiError) {
          (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = false;
          (window as any).popup('<div><h4>Error Code: ' + (window as any).toHex(error.errorCode) + '<br>Error: ' + error.message + '</h4></div>');
        } else if (error instanceof RTSPOverWebSocketBaseError) {
          (window as any).popup('<div><h4>getOverlappedIdList error: ' + error.errorCode + '<br>message: ' + error.message + '</h4></div>');
        } else if (error instanceof DOMException) {
          (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = false;
          (window as any).popup('<div><h4>Error Code: ' + (window as any).toHex((error as any).errorCode) + '<br>Error: ' + error.message + '</h4></div>');
        }
        (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = false;
        if (!state.sunapiInitRerunRequested) {
          noteSunapiInitFailed(error); // FR-4.12.1
        }
        settleSunapiInit();
      });
  } catch (error: any) {
    noteSunapiInitFailed(error); // FR-4.12.1
    settleSunapiInit();
    changedebug('initSunapiManager: ' + fastJsonStringfy(error));
    if (error instanceof AuthError) {
      (document.querySelector('input[id="use_sunapi_client_checkbox"]') as HTMLInputElement).checked = false;
      (window as any).popup('<div><h4>Error Code: ' + (window as any).toHex(error.errorCode) + '<br>Error: ' + error.message + '</h4></div>');
    }
  }
}

/** FR-4.5: SUNAPI Off -- detach the client and revert the SUNAPI-driven UI.
 *  Also re-applied by a cancelled initSunapiManager() chain when it settles. */
function applySunapiOffState(): void {
  (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked = false;
  state.getSelectedPlayer().sunapiClient = null;
  // REQ-PLY-125 (rtsp-over-websocket) follow-up, reported directly by the
  // user: `eventsources.cgi?msubmenu=earlyfiredetection&action=check` kept
  // firing after the SUNAPI connection itself was turned off here -- the
  // player's own `stop()` only covers the RTSP-stream lifecycle, but the
  // 1s check poll (running on this page's own `state.getSunapiManager()`
  // instance) belongs to the *SUNAPI connection's* lifecycle instead,
  // which this branch owns. The reconnect branch below doesn't need its
  // own call here -- see `initSunapiManager()`'s own comment, which covers
  // every reconnect path (this `else` branch included) in one place.
  // Idempotent (a no-op if nothing was ever shown) -- see
  // `stopEarlyFireDetection()`'s own doc comment.
  state.getSelectedPlayer().stopEarlyFireDetection();
  // FR-8.7: SUNAPI Off -- SIP 폴링 중지 + Call 버튼 숨김(Talk 아이콘 복원).
  resetSipCall();
  resetFisheyeDewarp();
  // No SUNAPI channel/profile list to choose from anymore.
  setChannelWidgetMode(false);
  setProfileWidgetMode(false);
  state.deviceInformation.channels = undefined;
  renderVideoProfileInfo();
  updatePlaybackSunapiUIVisibility();
  noteSunapiOff(); // FR-4.12.1
}

/** FR-4.5: the switch itself (docs/switch-component/) and its Off/On branch. */
export function on_change_use_sunapi_client(): void {
  const checkbox = document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement;
  if (checkbox.checked === false) {
    // Cancels an initSunapiManager() chain still in flight (and any re-run
    // queued for it) -- otherwise its success handler re-checked the switch
    // and re-attached player.sunapiClient after the user turned it Off.
    state.sunapiInitGeneration += 1;
    state.sunapiInitRerunRequested = false;
    applySunapiOffState();
  } else {
    state.getSelectedPlayer().sunapiClient = null;
    // FR-7.8.1 v2 (src/shared-v2/-only): #event_rules_language now lives in
    // the Device panel (next to Is Android?), fetched as soon as SUNAPI
    // turns On regardless of Play Type -- requested directly by the user.
    // fetchDeviceLanguage() itself is called from inside
    // initSunapiManager()'s own attributes.cgi success handler below, not
    // fired here concurrently with it -- see that call site's comment.
    initSunapiManager();
  }
  // FR-7.8 (src/shared-v2/-only): switches #playback_control /
  // #playback_control_calendar based on this checkbox + Playback mode.
  updatePlaybackSunapiUIVisibility();
}

export function setupDevice(): void {
  // FR-15's original startup block (window.ts ~L380-414) disables this
  // until a SUNAPI session actually supplies a timezone list. #use_gmt
  // itself starts unchecked from window.html's own markup (no `checked`
  // attribute); the select's default value is forced to GMT (`0`) here
  // rather than relying on option order (the first <option> is GMT-12:00).
  (document.getElementById('timezone') as HTMLSelectElement).disabled = true;
  (document.getElementById('timezone') as HTMLSelectElement).value = '0';

  document.getElementById('device_type')!.addEventListener('change', setdevicetype);
  document.getElementById('hostname')!.addEventListener('change', changehostname);
  document.getElementById('port')!.addEventListener('change', changeport);
  document.querySelectorAll('input[type="radio"][name="http_type"]').forEach((el) => {
    el.addEventListener('change', changehttptype);
  });
  mountSwitch({
    containerId: 'http_type_toggle',
    variant: 'segmented',
    options: [{ value: 'http', label: 'HTTP' }, { value: 'https', label: 'HTTPS' }],
  });
  document.querySelectorAll('input[type="radio"][name="http_type"]').forEach((el) => {
    el.addEventListener('change', onchangehttptype);
  });
  document.getElementById('channel')!.addEventListener('change', changechannel);
  document.getElementById('profile')!.addEventListener('change', changeprofile);

  document.getElementById('use_gmt')!.addEventListener('change', changeusegmt);
  document.getElementById('timezone')!.addEventListener('change', changetimezone);
  mountSwitch({
    containerId: 'use_gmt_toggle',
    variant: 'segmented',
    options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }],
  });

  document.getElementById('use_sunapi_client_checkbox')!.addEventListener('click', on_change_use_sunapi_client);
  mountSwitch({
    containerId: 'sunapi_toggle',
    variant: 'segmented',
    options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }],
  });

  document.getElementById('is_android')!.addEventListener('change', onchangeandroid);

  if (!IS_EXTENSION) {
    (document.getElementById('native_tls_proxy_field') as HTMLElement).style.display = 'none';

    // Outside the extension, this page is itself served over http:// or
    // https:// (the nodejs example server / any plain web host) -- unlike
    // the extension (a chrome-extension:// page with no scheme of its
    // own), the camera connection's own HTTP/HTTPS choice here isn't
    // actually free: an https:// page can't issue http:// XHR/WebSocket
    // requests at all (mixed-content blocking), and there's no reason to
    // deliberately downgrade an http:// page to https: either. Locking the
    // toggle to match `location.protocol` -- rather than leaving it a free
    // choice that mixed-content blocking would silently break for one of
    // the two options -- was requested directly by the user.
    const isHttpsPage = document.location.protocol === 'https:';
    (document.getElementById('http_radio') as HTMLInputElement).checked = !isHttpsPage;
    (document.getElementById('https_radio') as HTMLInputElement).checked = isHttpsPage;
    (document.getElementById('http_radio') as HTMLInputElement).disabled = true;
    (document.getElementById('https_radio') as HTMLInputElement).disabled = true;

    // Applied to every player element directly, not via changehttptype()/
    // onchangehttptype(): this runs before setupDiscovery()'s
    // onPlayerSelect() has chosen a player, so state.getSelectedPlayer() is
    // still null here. Those two then threw inside their own try/catch,
    // leaving every player at its markup default (port="80", https false),
    // and onPlayerSelect() copied that port 80 back into #port. Harmless on
    // an http:// page (the defaults already match); on an https:// page
    // (GitHub Pages) it gave HTTPS radios + port 80 + player.https false, so
    // SUNAPI went to https://<host>:80. Reported directly by the user.
    const lockedPort = isHttpsPage ? '443' : '80';
    (document.getElementById('port') as HTMLInputElement).value = lockedPort;
    // Only assign when the value actually differs: the player fires a
    // `changeport` event on every .port assignment, even an unchanged one,
    // which logs an extra "onchangeport" debug line on http:// pages that
    // the legacy page never logged (equivalence TC-23).
    document.querySelectorAll('rtsp-over-websocket').forEach((element: any) => {
      if (String(element.port) !== lockedPort) element.port = lockedPort;
      if (Boolean(element.https) !== isHttpsPage) element.https = isHttpsPage;
    });
  }
}
