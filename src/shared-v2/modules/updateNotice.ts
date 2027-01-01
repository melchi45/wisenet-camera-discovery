// FR-12.17: the button in the header, its dialog, and the section in ⚙️ Settings. Extension only,
// and only when it was loaded from a folder: a store updates an extension by itself.

import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import { setupDialog, type DialogController } from './dialog';
import { makeCheckboxRow } from './startupWindowSettings';
import { changeState, checkNow, isDue, isNewer, NEWS_URL, updateState } from './updateCheck';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

/** Not among the first things that the page does. */
const START_MS = 5000;
const LOOK_MS = 30 * 60 * 1000;

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const isOffered = (): boolean => typeof IS_EXTENSION !== 'undefined' && IS_EXTENSION && typeof chrome !== 'undefined' && typeof chrome.runtime?.getManifest === 'function' && chrome.runtime.getManifest().update_url === undefined;
const ownVersion = (): string => String(chrome.runtime.getManifest().version);
const isWindows = (): boolean => navigator.userAgent.includes('Windows');

let dialog: DialogController | null = null;
let isChecking = false;
let hasFailed = false;

function render(): void {
  const { isEnabled, latest, skipped, checkedAt } = updateState();
  const isNew = latest !== null && isNewer(latest.version, ownVersion());
  const button = byId('update_button');
  button.hidden = !(isNew && isEnabled && latest.version !== skipped);
  button.textContent = isNew ? t('update.button', { version: latest.version }) : '';
  if (isNew) {
    byId('update_text').textContent = t('update.text', { version: latest.version, own: ownVersion() });
    (byId('update_download') as HTMLAnchorElement).href = latest.url;
  }
  const status = document.getElementById('settings_update_status');
  if (status === null) return;
  (document.getElementById('settings_update_enabled') as HTMLInputElement).checked = isEnabled;
  (document.getElementById('settings_update_now') as HTMLButtonElement).disabled = isChecking;
  const now = isChecking ? t('update.checking') : hasFailed ? t('update.failed') : isNew ? t('update.button', { version: latest.version })
    : checkedAt > 0 ? t('update.none', { time: new Date(checkedAt).toLocaleString() }) : '';
  status.textContent = [t('update.own', { version: ownVersion() }), now].filter((part) => part !== '').join(' ');
}

async function check(): Promise<void> {
  if (isChecking) return;
  isChecking = true;
  hasFailed = false;
  render();
  try {
    await checkNow(isWindows());
  } catch {
    hasFailed = true; // told in the settings only
  }
  isChecking = false;
  render();
}

/** Idempotent, as the other sections of the settings. */
export function mountUpdateSettings(containerId: string): void {
  const container = document.getElementById(containerId);
  if (!isOffered() || container === null || document.getElementById('settings_update') !== null) return;
  const section = document.createElement('div');
  section.id = 'settings_update';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'update.heading');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'settings_update_enabled';
  const now = document.createElement('button');
  now.type = 'button';
  now.id = 'settings_update_now';
  translateElement(now, 'update.now');
  const status = document.createElement('p');
  status.id = 'settings_update_status';
  status.setAttribute('role', 'status');
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'update.hint');
  section.append(heading, makeCheckboxRow('update.enabled', input), now, status, hint);
  container.append(section);
  input.addEventListener('change', () => {
    changeState({ isEnabled: input.checked });
    render();
  });
  now.addEventListener('click', () => {
    changeState({ skipped: '' });
    void check();
  });
  render();
}

export function setupUpdateNotice(): void {
  if (!isOffered()) return;
  dialog = setupDialog('update_modal');
  (byId('update_news') as HTMLAnchorElement).href = NEWS_URL;
  byId('update_button').addEventListener('click', () => dialog?.open());
  byId('update_skip').addEventListener('click', () => {
    changeState({ skipped: updateState().latest?.version ?? '' });
    dialog?.close();
    render();
    byId('settings_button').focus(); // the button that opened it is gone
  });
  onLocaleChanged(render);
  render();
  const look = (): void => { if (isDue(updateState(), Date.now())) void check(); };
  window.setTimeout(look, START_MS);
  window.setInterval(look, LOOK_MS);
}
