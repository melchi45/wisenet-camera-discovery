// FR-4.12 (src/shared-v2/-only): Control panel layout -- the connection card
// (Connect/Disconnect + status), the device summary card, the Control tabs,
// and the discovery list's recent-device chips. docs/window-ui/DESIGN.md
// "FR-4.12: Control panel layout". Requested directly by the user.
//
// Connect does not add a new connection path: it drives the existing
// controls -- the SUNAPI switch (device.ts's initSunapiManager() chain) and
// then Play -- so every existing rule (FR-4.11 re-run queueing, FR-15.5
// cancellation, native TLS proxy) still applies. device.ts reports the
// chain's outcome back through the note*() functions below.

import { state } from './state';
import { initSunapiManager } from './device';
import { cancelPendingPlay, play, onStopClick } from './videoControl';
import { getFisheyeDewarpState } from './fisheyeDewarp';
import { subscribePlayerEvent } from './playerEventHub';
import { closeChannelGrid, openRememberedChannelGrid } from './channelGrid';
import { setCameraCertificateActionVisible, setupCameraCertificateAction } from './cameraCertificate';
import { onLocaleChanged, t, translateElement, type MessageKey } from '../../component/i18n/i18n';
import { rememberDeviceDetails } from './installationReport';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: any;
declare var RTSPOverWebSocketPlayType: any;

/** 'attention': Connect found a required field empty (checkUserAccount()'s
 *  AuthError) -- nothing was sent, so it is not a red 'failed'. */
export type ConnectionPhase = 'idle' | 'attention' | 'connecting' | 'connected' | 'failed';

/** checkUserAccount()'s AuthError messages (helpers.ts) -> the empty field
 *  and what the status line says. FR-4.12.5. */
const MISSING_FIELD: Record<string, { id: string; key: MessageKey }> = {
  'Invalid User Name': { id: 'username', key: 'status.enterUser' },
  'Invalid User Password': { id: 'password', key: 'status.enterPassword' },
  'Invalid hostname': { id: 'hostname', key: 'status.enterHost' },
  'Invalid port number': { id: 'port', key: 'status.enterPort' },
};

const TAB_STORAGE_KEY = 'wisenet-control-tab';
const RECENT_STORAGE_KEY = 'wisenet-recent-devices';
const RECENT_MAX = 6;
const TABS = ['video', 'audio', 'tools', 'advanced'] as const;
type ControlTab = (typeof TABS)[number];

interface RecentDevice {
  name: string;
  ip: string;
  port: string;
  protocol: 'http' | 'https';
}

/** Set by Connect; a successful SUNAPI chain then starts Play once. */
let playAfterConnect = false;
let phase: ConnectionPhase = 'idle';
/** The status line's text and hint, kept as functions so a language change
 *  (docs/i18n-component/) can re-render them without re-running setStatus()'s
 *  side effects. */
let statusText: () => string = () => t('status.notConnected');
let statusHint: () => string = () => '';

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function currentTarget(): { host: string; port: string; protocol: 'http' | 'https' } {
  const host = (byId<HTMLInputElement>('hostname')?.value ?? '').trim();
  const port = (byId<HTMLInputElement>('port')?.value ?? '').trim();
  const protocol = byId<HTMLInputElement>('https_radio')?.checked ? 'https' : 'http';
  return { host, port, protocol };
}

function targetLabel(target = currentTarget()): string {
  const { host, port, protocol } = target;
  return host === '' ? t('status.noHostname') : `${protocol}://${host}${port !== '' ? ':' + port : ''}`;
}

// ---------------------------------------------------------------------
// FR-4.12.1: status line.
// ---------------------------------------------------------------------

export function getConnectionPhase(): ConnectionPhase {
  return phase;
}

function clearMissingField(): void {
  document.querySelectorAll('#device input[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
}

function renderStatusText(): void {
  const textEl = byId('connection_status_text');
  if (textEl !== null) {
    textEl.textContent = statusText();
  }
  const hintEl = byId('connection_hint');
  if (hintEl !== null) {
    const hint = statusHint();
    hintEl.textContent = hint;
    hintEl.hidden = hint === '';
  }
}

/** FR-2.17: told when Connect could not connect. `errorCode` is NaN when the
 *  user name, password or address is missing. */
const failureListeners: ((errorCode: number) => void)[] = [];

export function subscribeConnectionFailure(listener: (errorCode: number) => void): void {
  failureListeners.push(listener);
}

/** FR-5.5: told after every change of the phase. */
let phaseListener: () => void = () => {};

export function subscribeConnectionPhase(listener: () => void): void {
  phaseListener = listener;
}

function setStatus(next: ConnectionPhase, text: () => string, hint: () => string = () => '', missingFieldId = ''): void {
  phase = next;
  statusText = text;
  statusHint = hint;
  clearMissingField();
  if (missingFieldId !== '') {
    const field = byId<HTMLInputElement>(missingFieldId);
    if (field !== null) {
      field.setAttribute('aria-invalid', 'true');
      field.addEventListener('input', clearMissingField, { once: true });
    }
  }
  const status = byId('connection_status');
  if (status !== null) {
    status.dataset.phase = next;
  }
  renderStatusText();
  // FR-4.12.6: only noteSunapiInitFailed() shows it again, after this.
  setCameraCertificateActionVisible(false);
  const connect = byId<HTMLButtonElement>('camera_connect');
  if (connect !== null) {
    connect.disabled = next === 'connecting';
  }
  updateDisconnectEnabled();
  phaseListener();
}

function updateDisconnectEnabled(): void {
  const disconnect = byId<HTMLButtonElement>('camera_disconnect');
  if (disconnect === null) return;
  const player = state.getSelectedPlayer();
  const streaming = player !== null && (player.isplay === true || player.readyState === RTSPOverWebSocketPlayState?.PAUSED);
  disconnect.disabled = !(phase === 'connected' || phase === 'connecting' || streaming);
}

function connectedText(): string {
  const info = state.deviceInformation.deviceInfo;
  const parts = [t('status.connected')];
  if (info && typeof info.Model === 'string' && info.Model !== '') {
    parts.push(info.Model);
  }
  if (info && typeof info.FirmwareVersion === 'string' && info.FirmwareVersion !== '') {
    parts.push('FW ' + info.FirmwareVersion);
  }
  if (parts.length === 1) {
    parts.push(targetLabel());
  }
  return parts.join(' · ');
}

/** Classifies a failed SUNAPI chain (or a checkUserAccount() AuthError) into
 *  a short reason and what to do about it. Codes come from the player
 *  package's SunapiClient: an XHR status (401, 490 account lock, 408 its own
 *  5 s timeout) or 0 when the request never completed (unreachable host,
 *  refused port, or a TLS certificate the browser rejected). */
export function describeConnectionFailure(
  error: any,
  target = currentTarget(),
): { text: string; hint: string; missingFieldId?: string; certificate?: boolean } {
  const AuthErrorCtor = (window as any).AuthError;
  if (typeof AuthErrorCtor === 'function' && error instanceof AuthErrorCtor) {
    // FR-4.12.5: one neutral line naming the empty field -- the raw
    // "Invalid User Password" message is not repeated as a hint.
    const missing = MISSING_FIELD[String(error.message)];
    return missing !== undefined
      ? { text: t(missing.key), hint: '', missingFieldId: missing.id }
      : { text: t('status.fillIn'), hint: '' };
  }
  const code = Number(error?.errorCode);
  if (code === 401) {
    return { text: t('status.auth401'), hint: t('status.auth401Hint') };
  }
  if (code === 490) {
    return { text: t('status.locked490'), hint: t('status.locked490Hint') };
  }
  if (code === 408) {
    return { text: t('status.timeout408'), hint: t('status.timeout408Hint') };
  }
  if (code === 0 || (Number.isNaN(code) && error?.name === 'TypeError')) {
    const base = t('status.cantReach', { target: `${target.protocol}://${target.host}${target.port !== '' ? ':' + target.port : ''}` });
    if (target.protocol === 'https') {
      const certHint = IS_EXTENSION ? t('status.certHintExtension') : t('status.certHintPage');
      // FR-4.12.6: #camera_accept_certificate opens that address.
      return { text: t('status.unreachable'), hint: `${base} ${certHint}`, certificate: true };
    }
    return { text: t('status.unreachable'), hint: `${base} ${t('status.checkNetwork')}` };
  }
  // The camera's own message stays as it came (not translated).
  const message = typeof error?.message === 'string' && error.message !== '' ? error.message : t('status.unknownError');
  return { text: Number.isFinite(code) ? t('status.sunapiError', { code }) : t('status.failed'), hint: message };
}

// ---------------------------------------------------------------------
// Hooks called from device.ts / playbackCalendar.ts.
// ---------------------------------------------------------------------

/** initSunapiManager() has started a chain. */
export function noteSunapiInitStarted(): void {
  const target = currentTarget();
  setStatus('connecting', () => t('status.connecting', { target: targetLabel(target) }));
}

/** The chain finished and SUNAPI is On. */
export function noteSunapiInitSucceeded(): void {
  setStatus('connected', connectedText);
  rememberRecentDevice();
  renderDeviceSummary();
  if (playAfterConnect) {
    playAfterConnect = false;
    if (openRememberedChannelGrid()) return; // FR-5.5
    const player = state.getSelectedPlayer();
    // Playback has nothing to play until a time is picked (#138).
    if (player !== null && player.isplay !== true && !(player.playType === RTSPOverWebSocketPlayType.PLAYBACK && !player.startTime)) {
      play();
    }
  }
}

/** The chain failed (SUNAPI switch already turned back Off by device.ts). */
export function noteSunapiInitFailed(error: unknown): void {
  playAfterConnect = false;
  const target = currentTarget();
  const { missingFieldId, certificate } = describeConnectionFailure(error, target);
  const AuthErrorCtor = (window as any).AuthError;
  const isMissingInput = typeof AuthErrorCtor === 'function' && error instanceof AuthErrorCtor;
  setStatus(
    isMissingInput ? 'attention' : 'failed',
    () => describeConnectionFailure(error, target).text,
    () => describeConnectionFailure(error, target).hint,
    missingFieldId ?? '',
  );
  setCameraCertificateActionVisible(certificate === true);
  renderDeviceSummary();
  const errorCode = isMissingInput ? NaN : Number((error as { errorCode?: unknown } | null)?.errorCode ?? 0);
  failureListeners.forEach((listener) => listener(errorCode));
}

/** SUNAPI turned Off (by the user, Disconnect, a Discovery selection, or a
 *  cancelled chain). A failed chain does not come through here -- device.ts
 *  only unchecks the switch then -- so its reason stays on screen until the
 *  next attempt or the next Off. */
export function noteSunapiOff(): void {
  playAfterConnect = false;
  state.deviceInformation.deviceInfo = undefined;
  setStatus('idle', () => t('status.notConnected'));
  renderDeviceSummary();
}

/** What a SUNAPI chain signed in with. The card may show another device by the
 *  time an answer comes. */
export interface Login { host: string; port: string; username: string; password: string }

/** docs/saved-accounts/ FR-1: told when a device gave its information, which it
 *  does only after a login. */
let loginListener: (login: Login, info: any) => void = () => {};

export function subscribeLogin(listener: (login: Login, info: any) => void): void {
  loginListener = listener;
}

/** playbackCalendar.ts's fetchDeviceLanguage() got system.cgi deviceinfo. */
export function noteDeviceInfo(info: any, login: Login | null): void {
  if (login !== null && info) loginListener(login, info);
  state.deviceInformation.deviceInfo = info;
  if (phase === 'connected') {
    setStatus('connected', connectedText);
  }
  updateRecentDeviceName(info);
  renderDeviceSummary();
}

// ---------------------------------------------------------------------
// FR-4.12.1: Connect / Disconnect.
// ---------------------------------------------------------------------

export function connectCamera(): void {
  if (state.getSelectedPlayer() === null) {
    return;
  }
  playAfterConnect = true;
  const sunapi = byId<HTMLInputElement>('use_sunapi_client_checkbox');
  if (sunapi === null) return;
  if (sunapi.checked) {
    // Already On: re-run the chain against the current fields (queued by
    // FR-4.11 if one is still running).
    initSunapiManager();
  } else {
    // Same path as clicking the switch: toggles it On, then its click
    // listener (on_change_use_sunapi_client()) starts the chain.
    sunapi.click();
  }
}

export function disconnectCamera(): void {
  playAfterConnect = false;
  closeChannelGrid({ leaving: true });
  cancelPendingPlay();
  const player = state.getSelectedPlayer();
  if (player !== null && (player.isplay === true || player.readyState === RTSPOverWebSocketPlayState?.PAUSED)) {
    onStopClick();
  }
  const sunapi = byId<HTMLInputElement>('use_sunapi_client_checkbox');
  if (sunapi !== null && sunapi.checked) {
    sunapi.click(); // -> on_change_use_sunapi_client()'s Off branch
  }
  setStatus('idle', () => t('status.notConnected'));
  renderDeviceSummary();
}

// ---------------------------------------------------------------------
// FR-4.12.1: stream indicator.
// ---------------------------------------------------------------------

/** FR-5.5: another player was selected. */
export function syncStreamIndicator(): void {
  onPlayerStateChangeForStatus({ detail: { elementId: state.selectedPlayerId, readyState: state.getSelectedPlayer().readyState } });
}

function onPlayerStateChangeForStatus(evt: any): void {
  const elementId = evt?.detail?.elementId ?? (evt?.target as HTMLElement | null)?.id;
  if (elementId !== state.selectedPlayerId) return;
  const indicator = byId('stream_status');
  if (indicator === null) return;
  const readyState = evt?.detail?.readyState;
  if (readyState === RTSPOverWebSocketPlayState?.PLAYING) {
    const el = document.getElementById(elementId) as any;
    const isPlayback = el && RTSPOverWebSocketPlayType && el.playType === RTSPOverWebSocketPlayType.PLAYBACK;
    translateElement(indicator, isPlayback ? 'status.playback' : 'status.live');
    indicator.dataset.state = 'playing';
    indicator.hidden = false;
  } else if (readyState === RTSPOverWebSocketPlayState?.PAUSED) {
    translateElement(indicator, 'status.paused');
    indicator.dataset.state = 'paused';
    indicator.hidden = false;
  } else if (readyState === RTSPOverWebSocketPlayState?.STOPPED) {
    indicator.hidden = true;
    indicator.removeAttribute('data-i18n');
    indicator.textContent = '';
  }
  updateDisconnectEnabled();
}

// ---------------------------------------------------------------------
// FR-4.12.2: device summary card.
// ---------------------------------------------------------------------

function addItem(list: HTMLElement, label: MessageKey | string, value: unknown): void {
  if (value === undefined || value === null || value === '') return;
  const wrap = document.createElement('div');
  const dt = document.createElement('dt');
  dt.textContent = label.includes('.') ? t(label as MessageKey) : label;
  const dd = document.createElement('dd');
  dd.textContent = String(value);
  dd.title = String(value);
  wrap.append(dt, dd);
  list.append(wrap);
}

export function renderDeviceSummary(): void {
  const card = byId('device_summary');
  const list = byId('device_summary_list');
  const caps = byId('device_capabilities');
  if (card === null || list === null || caps === null) return;
  list.replaceChildren();
  caps.replaceChildren();
  if (phase !== 'connected') {
    card.hidden = true;
    return;
  }
  const info = state.deviceInformation.deviceInfo ?? {};
  const player = state.getSelectedPlayer();
  rememberDeviceDetails(currentTarget().host, info.ConnectedMACAddress, {
    model: String(info.Model ?? ''), firmware: String(info.FirmwareVersion ?? ''), serial: String(info.SerialNumber ?? ''),
  }); // FR-2.14
  addItem(list, 'device.model', info.Model);
  addItem(list, 'device.name', info.DeviceName);
  addItem(list, 'device.firmware', info.FirmwareVersion);
  addItem(list, 'device.serial', info.SerialNumber);
  addItem(list, 'MAC', info.ConnectedMACAddress);
  addItem(list, 'device.address', targetLabel());
  const channels = state.deviceInformation.channels;
  if (Array.isArray(channels)) {
    addItem(list, 'device.channels', channels.length);
  }
  addItem(list, 'device.timeZone', state.deviceInformation.timezone?.TimeZone);
  addItem(list, 'SUNAPI (CGI)', info.CGIVersion);
  addItem(list, 'ONVIF', info.ONVIFVersion);

  const capabilities: string[] = [];
  if (state.getSunapiManager?.()?.supportSIP === true) capabilities.push(t('device.sipCall'));
  if (getFisheyeDewarpState().supported) capabilities.push(t('device.fisheye'));
  if (player?.motionDetection === true) capabilities.push(t('device.motionDetection'));
  if (player?.temperatureDetection === true) capabilities.push(t('device.temperature'));
  if (player?.earlyFireDetection === true) capabilities.push(t('device.earlyFireDetection'));
  capabilities.forEach((name) => {
    const badge = document.createElement('span');
    badge.className = 'capability-badge';
    badge.textContent = name;
    caps.append(badge);
  });
  card.hidden = false;
}

// ---------------------------------------------------------------------
// FR-4.12.5: Control tabs.
// ---------------------------------------------------------------------

export function selectControlTab(tab: ControlTab, focus = false): void {
  TABS.forEach((name) => {
    const button = byId<HTMLButtonElement>(`control_tab_${name}_button`);
    const panel = byId(`control_tab_${name}`);
    const selected = name === tab;
    if (button !== null) {
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected && focus) button.focus();
    }
    if (panel !== null) {
      panel.hidden = !selected;
    }
  });
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    // Best-effort, like the other layout preferences.
  }
}

function setupControlTabs(): void {
  TABS.forEach((name, index) => {
    const button = byId<HTMLButtonElement>(`control_tab_${name}_button`);
    if (button === null) return;
    button.addEventListener('click', () => selectControlTab(name));
    button.addEventListener('keydown', (event) => {
      let next: number | null = null;
      if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = TABS.length - 1;
      if (next !== null) {
        event.preventDefault();
        selectControlTab(TABS[next], true);
      }
    });
  });
  let saved: string | null;
  try {
    saved = localStorage.getItem(TAB_STORAGE_KEY);
  } catch {
    saved = null;
  }
  selectControlTab((TABS as readonly string[]).includes(saved ?? '') ? (saved as ControlTab) : 'video');
}

// ---------------------------------------------------------------------
// FR-4.12.4: recent devices (never credentials).
// ---------------------------------------------------------------------

export function loadRecentDevices(): RecentDevice[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((d) => d && typeof d.ip === 'string' && d.ip !== '')
      .map((d): RecentDevice => ({
        name: typeof d.name === 'string' ? d.name : '',
        ip: d.ip,
        port: typeof d.port === 'string' ? d.port : String(d.port ?? ''),
        protocol: d.protocol === 'https' ? 'https' : 'http',
      }))
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function saveRecentDevices(list: RecentDevice[]): void {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Best-effort.
  }
  renderRecentDevices();
}

function discoveredName(ip: string): string {
  const row = state.dataSet.find((r) => r[1] === ip);
  return row ? String(row[0]) : '';
}

/** FR-2.17: a tour connects to devices the user did not choose one by one. */
let recentDevicesPaused = false;

export function setRecentDevicesPaused(paused: boolean): void {
  recentDevicesPaused = paused;
}

function rememberRecentDevice(): void {
  if (recentDevicesPaused) return;
  const { host, port, protocol } = currentTarget();
  if (host === '') return;
  const list = loadRecentDevices().filter((d) => d.ip !== host);
  const model = state.deviceInformation.deviceInfo?.Model;
  list.unshift({ name: typeof model === 'string' && model !== '' ? model : discoveredName(host), ip: host, port, protocol });
  saveRecentDevices(list);
}

function updateRecentDeviceName(info: any): void {
  const model = info?.Model;
  if (typeof model !== 'string' || model === '') return;
  const { host } = currentTarget();
  const list = loadRecentDevices();
  const entry = list.find((d) => d.ip === host);
  if (entry === undefined || entry.name === model) return;
  entry.name = model;
  saveRecentDevices(list);
}

/** Set by discovery.ts: applies a device to the connection fields exactly as
 *  selecting its row does (FR-2.5). Injected to avoid an import cycle. */
let applyDeviceSelection: ((rowData: string[]) => void) | null = null;

export function setDeviceSelectionHandler(handler: (rowData: string[]) => void): void {
  applyDeviceSelection = handler;
}

export function renderRecentDevices(): void {
  const container = byId('recent_devices');
  if (container === null) return;
  const list = loadRecentDevices();
  container.replaceChildren();
  container.hidden = list.length === 0;
  if (list.length === 0) return;
  const label = document.createElement('span');
  label.className = 'recent-devices-label';
  translateElement(label, 'discovery.recent');
  container.append(label);
  list.forEach((device) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'recent-device';
    chip.dataset.ip = device.ip;
    chip.textContent = device.name !== '' ? `${device.name} · ${device.ip}` : device.ip;
    chip.title = t('discovery.recentConnectTo', { target: `${device.protocol}://${device.ip}${device.port !== '' ? ':' + device.port : ''}` });
    chip.addEventListener('click', () => {
      if (applyDeviceSelection !== null) {
        const url = `${device.protocol}://${device.ip}${device.port !== '' ? ':' + device.port : ''}/`;
        applyDeviceSelection([device.name, device.ip, '', device.port, url, device.protocol]);
      }
      connectCamera();
    });
    container.append(chip);
  });
}

// ---------------------------------------------------------------------
// FR-4.12.4: collapsible discovery list.
// ---------------------------------------------------------------------

function setupDiscoveryCollapse(): void {
  const button = byId<HTMLButtonElement>('discovery_collapse');
  const body = byId('discovery_body');
  if (button === null || body === null) return;
  button.addEventListener('click', () => {
    const collapse = !body.classList.contains('is-collapsed');
    body.classList.toggle('is-collapsed', collapse);
    button.setAttribute('aria-expanded', String(!collapse));
    translateElement(button, collapse ? 'discovery.showList' : 'discovery.hideList');
  });
}

// ---------------------------------------------------------------------

export function setupConnectionPanel(): void {
  byId('camera_connect')?.addEventListener('click', connectCamera);
  byId('camera_disconnect')?.addEventListener('click', disconnectCamera);
  setupCameraCertificateAction();
  // Not element.addEventListener(): the player keeps only one listener per
  // type (playerEventHub.ts) -- this one was silently dropped before FR-6.15.
  subscribePlayerEvent('statechange', onPlayerStateChangeForStatus);
  setupControlTabs();
  setupDiscoveryCollapse();
  renderRecentDevices();
  setStatus('idle', () => t('status.notConnected'));
  // docs/i18n-component/: text this module builds from state is re-rendered;
  // markup and translateElement() text is handled by applyTranslations().
  onLocaleChanged(() => {
    renderStatusText();
    renderDeviceSummary();
    renderRecentDevices();
  });
}
