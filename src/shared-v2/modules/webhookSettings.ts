// FR-12.18 (extension only): "Messages to another program", a section of the ⚙️
// Settings dashboard. background.ts and the native host send them, so the setting
// is in chrome.storage.local and the last result in chrome.storage.session.

import { getLocale, onLocaleChanged, t, translateElement, type MessageKey } from '../../component/i18n/i18n';
import { makeCheckboxRow } from './startupWindowSettings';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'webhook';
const STATE_KEY = 'webhookState';
const TEST_KEY = 'webhookTest';

interface Setting { enabled: boolean; url: string; changes: boolean; events: boolean }

/** As normalizeWebhook() of background.ts. */
function accept(raw: any): Setting {
  return { enabled: raw?.enabled === true, url: typeof raw?.url === 'string' ? raw.url : '', changes: raw?.changes !== false, events: raw?.events !== false };
}

/** What webhook.ts takes: http(s), without a user name or password. */
export function isWebhookAddress(text: string): boolean {
  try {
    const { protocol, username, password } = new URL(text);
    return (protocol === 'http:' || protocol === 'https:') && username === '' && password === '';
  } catch {
    return false;
  }
}

/** Idempotent; a no-op outside the extension. */
export function mountWebhookSettings(containerId: string): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage?.local || !chrome.storage.session) return;
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_webhook') !== null) return;

  let setting = accept(null);
  let last: { code: string; at: number } | null = null;
  let isTesting = false;

  const save = (change: Partial<Setting>): void => {
    setting = { ...setting, ...change };
    chrome.storage.local.set({ [SETTING_KEY]: setting });
    show();
  };
  const checkbox = (id: string, change: (isOn: boolean) => void): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.addEventListener('change', () => change(input.checked));
    return input;
  };
  const text = (key: MessageKey): HTMLElement => {
    const hint = document.createElement('p');
    hint.className = 'sd-settings-hint';
    translateElement(hint, key);
    return hint;
  };

  const section = document.createElement('div');
  section.id = 'settings_webhook';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'webhook.heading');

  const address = document.createElement('input');
  address.type = 'url';
  address.id = 'settings_webhook_url';
  address.placeholder = 'http://192.168.1.10:8123/api/webhook/…';
  address.spellcheck = false;
  address.autocomplete = 'off';
  const test = document.createElement('button');
  test.type = 'button';
  test.id = 'settings_webhook_test';
  translateElement(test, 'webhook.test');
  const controls = document.createElement('div');
  controls.className = 'sd-settings-inline';
  controls.append(address, test);
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  label.htmlFor = address.id;
  translateElement(label, 'webhook.url');
  row.append(label, controls);

  const enabled = checkbox('settings_webhook_enabled', (isOn) => save({ enabled: isOn }));
  const changes = checkbox('settings_webhook_changes', (isOn) => save({ changes: isOn }));
  const events = checkbox('settings_webhook_events', (isOn) => save({ events: isOn }));
  const status = document.createElement('p');
  status.id = 'settings_webhook_status';
  status.className = 'sd-settings-status';
  status.setAttribute('role', 'status');
  section.append(heading, makeCheckboxRow('webhook.enabled', enabled), row, makeCheckboxRow('webhook.changes', changes), makeCheckboxRow('webhook.events', events), status, text('webhook.hint'));
  container.append(section);

  function statusText(): string {
    const typed = address.value.trim();
    if (typed !== '' && !isWebhookAddress(typed)) return t('webhook.invalid');
    if (isTesting) return t('webhook.sending');
    if (last === null) return '';
    if (last.code === 'old') return t('network.oldHost');
    if (last.code === 'noHost') return t('settings.lds.waitingForHost');
    if (last.code === 'invalid') return t('webhook.invalid');
    const time = new Date(last.at).toLocaleTimeString(getLocale());
    return last.code === '' ? t('webhook.arrived', { time }) : t('webhook.failed', { time, problem: last.code });
  }

  function show(): void {
    enabled.checked = setting.enabled;
    changes.checked = setting.changes;
    events.checked = setting.events;
    enabled.disabled = setting.url === '' && !setting.enabled;
    const isUsable = isWebhookAddress(address.value.trim());
    test.disabled = !isUsable || isTesting;
    address.setAttribute('aria-invalid', String(address.value.trim() !== '' && !isUsable));
    status.textContent = statusText();
  }

  /** Only what is new: a wrong address stays in the field with its message. */
  const load = (raw: any): void => {
    const before = setting.url;
    setting = accept(raw);
    if (setting.url !== before && document.activeElement !== address) address.value = setting.url;
  };

  address.addEventListener('input', show);
  address.addEventListener('change', () => {
    const url = address.value.trim();
    if (url === '') save({ url, enabled: false });
    else if (isWebhookAddress(url)) save({ url });
    else show(); // not saved
  });
  test.addEventListener('click', () => {
    isTesting = true;
    show();
    chrome.storage.session.set({ [TEST_KEY]: Date.now() });
  });

  chrome.storage.local.get({ [SETTING_KEY]: null }, (data: any) => { load(data[SETTING_KEY]); show(); });
  chrome.storage.session.get({ [STATE_KEY]: null }, (data: any) => { last = data[STATE_KEY] ?? null; show(); });
  chrome.storage.onChanged.addListener((changed: any, area: string) => {
    if (area === 'local' && SETTING_KEY in changed) load(changed[SETTING_KEY].newValue);
    else if (area === 'session' && STATE_KEY in changed) {
      last = changed[STATE_KEY].newValue ?? null;
      isTesting = false;
    } else return;
    show();
  });
  onLocaleChanged(show);
  show();
}
