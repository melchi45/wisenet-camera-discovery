// FR-12.14 (extension only): "Notify when a camera is added, gone or changed", a
// section of the ⚙️ Settings dashboard. background.ts reads the setting, so it
// is in chrome.storage.local, as the startup window's (startupWindowSettings.ts).

import { translateElement } from '../../component/i18n/i18n';
import { makeCheckboxRow } from './startupWindowSettings';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'notifyDeviceChanges';

/** Idempotent; a no-op outside the extension or without chrome.storage. */
export function mountChangeNotificationSettings(containerId: string): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_notify_changes') !== null) return;

  const section = document.createElement('div');
  section.id = 'settings_notify_changes';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'settings.notify.heading');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'settings_notify_changes_enabled';
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'settings.notify.hint');
  section.append(heading, makeCheckboxRow('settings.notify.enabled', input), hint);
  container.append(section);

  input.addEventListener('change', () => { chrome.storage.local.set({ [SETTING_KEY]: input.checked }); });
  chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => { input.checked = data[SETTING_KEY] === true; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) input.checked = changes[SETTING_KEY].newValue === true;
  });
}
