// FR-12.15 (extension only): "Check results for AI apps", a section of the ⚙️
// Settings dashboard. On, the results of "Check devices" (FR-2.15) go to the
// native host, which keeps them for its MCP server (docs/mcp-server.md MCP-3).

import { t, translateElement } from '../../component/i18n/i18n';
import type { DeviceReadings } from './deviceCheck';
import { NativeHttp } from './nativeHttp';
import { OldHostError } from './networkTest';
import { makeCheckboxRow } from './startupWindowSettings';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'shareDeviceChecks';

export interface SharedCheck {
  name: string;
  ip: string;
  mac: string;
  checkedAt: string;
  readings: Omit<DeviceReadings, 'snapshot'>;
}

const available = (): boolean => typeof IS_EXTENSION !== 'undefined' && IS_EXTENSION && typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);

function isShared(): Promise<boolean> {
  return new Promise((resolve) => {
    if (available()) chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => resolve(data?.[SETTING_KEY] === true));
    else resolve(false);
  });
}

/** Does nothing with the setting off. Never rejects: the check itself worked. */
export async function shareChecks(http: NativeHttp, checks: SharedCheck[]): Promise<void> {
  if (checks.length === 0 || !await isShared()) return;
  await http.saveChecks(checks).catch((error) => console.warn('check results for AI apps not saved:', error));
}

/** Idempotent; a no-op outside the extension or without chrome.storage. */
export function mountCheckSharingSettings(containerId: string): void {
  const container = document.getElementById(containerId);
  if (!available() || container === null || container.querySelector('#settings_share_checks') !== null) return;

  const section = document.createElement('div');
  section.id = 'settings_share_checks';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'settings.checks.heading');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'settings_share_checks_enabled';
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'settings.checks.hint');
  const problem = document.createElement('p');
  problem.id = 'settings_share_checks_problem';
  problem.className = 'sd-settings-hint';
  problem.setAttribute('role', 'status');
  section.append(heading, makeCheckboxRow('settings.checks.enabled', input), hint, problem);
  container.append(section);

  input.addEventListener('change', () => {
    problem.textContent = '';
    if (input.checked) {
      chrome.storage.local.set({ [SETTING_KEY]: true });
      return;
    }
    // Off means that the kept results are gone too. Off at once, so that no check adds to them.
    chrome.storage.local.set({ [SETTING_KEY]: false });
    const http = new NativeHttp();
    void http.clearChecks().catch((error) => {
      problem.textContent = error instanceof OldHostError ? t('network.oldHost') : t('settings.checks.notDeleted', { message: String(error?.message ?? '') });
    }).finally(() => http.close());
  });
  void isShared().then((shared) => { input.checked = shared; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) input.checked = changes[SETTING_KEY].newValue === true;
  });
}
