// "Event alerts" in the Settings dashboard (docs/event-alerts/SRS.md, extension
// only): on or off, and for which cameras. background.ts does the rest, so the
// setting is in chrome.storage.local and what it tells in chrome.storage.session.

import { onLocaleChanged, t, translateElement, type MessageKey } from '../../component/i18n/i18n';
import { accountKey, onSavedAccountsChanged, savedAccounts } from './savedAccounts';
import { makeCheckboxRow } from './startupWindowSettings';
import { state } from './state';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'eventAlerts';
const STATE_KEY = 'eventAlertStates';
const MAX_CAMERAS = 16;

interface EventAlerts { enabled: boolean; motion: boolean; cameras: string[] }
interface Listed { mac: string; name: string }

const STATES: Record<string, MessageKey> = {
  watching: 'alerts.watching', noAnswer: 'check.unreachable', unsupported: 'alerts.unsupported',
  refused: 'alerts.refused', locked: 'alerts.locked', unreadable: 'alerts.unreadable',
};

let alerts: EventAlerts = { enabled: false, motion: true, cameras: [] };
let states: Record<string, string> = {};

/** As normalizeEventAlerts() of background.ts. */
function accept(raw: any): void {
  alerts = {
    enabled: raw?.enabled === true,
    motion: raw?.motion !== false,
    cameras: Array.isArray(raw?.cameras) ? raw.cameras.filter((mac: unknown) => typeof mac === 'string') : [],
  };
}

function save(change: Partial<EventAlerts>): void {
  alerts = { ...alerts, ...change };
  chrome.storage.local.set({ [SETTING_KEY]: alerts });
}

const isSaved = (mac: string): boolean => savedAccounts.has(mac) || savedAccounts.isRefused(mac) || savedAccounts.isLocked(mac);

/** Those of the discovery list with a saved account, then chosen ones that are not listed now. */
function listed(): Listed[] {
  const rows = new Map<string, Listed>();
  state.dataSet.forEach((row: string[]) => {
    const mac = accountKey(row[2]);
    if (mac !== '' && isSaved(mac)) rows.set(mac, { mac, name: `${row[0]} (${row[1]})` });
  });
  alerts.cameras.forEach((mac) => { if (!rows.has(mac) && isSaved(mac)) rows.set(mac, { mac, name: mac }); });
  return [...rows.values()];
}

function stateOf(mac: string): MessageKey | null {
  if (savedAccounts.isRefused(mac)) return 'alerts.refused';
  if (savedAccounts.isLocked(mac)) return 'alerts.locked';
  if (!alerts.cameras.includes(mac) || (!alerts.enabled && states[mac] === undefined)) return null; // the webhook can need them, too
  return STATES[states[mac]] ?? 'alerts.notFound';
}

function cameraRow({ mac, name }: Listed): HTMLElement {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = `settings_alerts_${mac.replace(/:/g, '')}`;
  input.dataset.mac = mac;
  input.checked = alerts.cameras.includes(mac);
  input.disabled = !input.checked && alerts.cameras.length >= MAX_CAMERAS;
  label.htmlFor = input.id;
  const key = stateOf(mac);
  label.textContent = key === null ? name : `${name} · ${t(key)}`;
  input.addEventListener('change', () => {
    save({ cameras: input.checked ? [...alerts.cameras, mac] : alerts.cameras.filter((one) => one !== mac) });
    show();
  });
  row.append(label, input);
  return row;
}

function show(): void {
  const list = document.getElementById('settings_alerts_cameras');
  if (list === null) return;
  (document.getElementById('settings_alerts_enabled') as HTMLInputElement).checked = alerts.enabled;
  (document.getElementById('settings_alerts_motion') as HTMLInputElement).checked = alerts.motion;
  const focused = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement.id : '';
  const cameras = listed();
  const message = document.createElement('p');
  message.className = 'sd-settings-hint';
  message.textContent = states.host === 'old' ? t('network.oldHost') : cameras.length === 0 ? t('alerts.none') : '';
  list.replaceChildren(...cameras.map(cameraRow), ...(message.textContent === '' ? [] : [message]));
  if (focused !== '') document.getElementById(focused)?.focus();
}

/** Idempotent; a no-op outside the extension. */
export function mountEventAlertSettings(containerId: string): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage?.local || !chrome.storage.session) return;
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_alerts') !== null) return;

  const section = document.createElement('div');
  section.id = 'settings_alerts';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'alerts.heading');
  const checkbox = (id: string, change: (isOn: boolean) => void): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.addEventListener('change', () => { change(input.checked); show(); });
    return input;
  };
  const list = document.createElement('div');
  list.id = 'settings_alerts_cameras';
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'alerts.hint');
  section.append(
    heading,
    makeCheckboxRow('alerts.enabled', checkbox('settings_alerts_enabled', (enabled) => save({ enabled }))),
    makeCheckboxRow('alerts.motion', checkbox('settings_alerts_motion', (motion) => save({ motion }))),
    list, hint,
  );
  container.append(section);

  chrome.storage.local.get({ [SETTING_KEY]: null }, (data: any) => { accept(data[SETTING_KEY]); show(); });
  chrome.storage.session.get({ [STATE_KEY]: {} }, (data: any) => { states = data[STATE_KEY] ?? {}; show(); });
  chrome.storage.onChanged.addListener((changes: any, area: string) => {
    if (area === 'local' && SETTING_KEY in changes) accept(changes[SETTING_KEY].newValue);
    else if (area === 'session' && STATE_KEY in changes) states = changes[STATE_KEY].newValue ?? {};
    else return;
    show();
  });
  onSavedAccountsChanged(show);
  onLocaleChanged(show);
  // The list grows with every answer of a search.
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('discover', () => { clearTimeout(timer); timer = setTimeout(show, 300); });
}
