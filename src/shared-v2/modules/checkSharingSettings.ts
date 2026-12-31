// FR-12.15 (extension only): "Check results for AI apps", a section of the ⚙️
// Settings dashboard. On, the results of "Check devices" (FR-2.15) go to the
// native host, which keeps them for its MCP server (docs/mcp-server.md MCP-3).
// FR-12.16: snapshots have a setting of their own, and a tick for each check (MCP-7).

import { ANALYSIS_SHARING_KEY } from './analysis/analysisSharing';
import { t, translateElement } from '../../component/i18n/i18n';
import type { MessageKey } from '../../component/i18n/i18n';
import type { DeviceReadings } from './deviceCheck';
import { NativeHttp } from './nativeHttp';
import { OldHostError } from './networkTest';
import { makeCheckboxRow } from './startupWindowSettings';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const CHECKS_KEY = 'shareDeviceChecks';
const SNAPSHOTS_KEY = 'shareDeviceSnapshots';

export interface SharedCheck {
  name: string;
  ip: string;
  mac: string;
  checkedAt: string;
  readings: Omit<DeviceReadings, 'snapshot'>;
}

export interface SharedSnapshot {
  name: string;
  ip: string;
  mac: string;
  takenAt: string;
  /** A data: URL. */
  picture: string;
}

const available = (): boolean => typeof IS_EXTENSION !== 'undefined' && IS_EXTENSION && typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);

function isOn(key: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (available()) chrome.storage.local.get({ [key]: false }, (data: any) => resolve(data?.[key] === true));
    else resolve(false);
  });
}

/** Does nothing with the setting off. Never rejects: the check itself worked. */
export async function shareChecks(http: NativeHttp, checks: SharedCheck[]): Promise<void> {
  if (checks.length === 0 || !await isOn(CHECKS_KEY)) return;
  await http.saveChecks(checks).catch((error) => console.warn('check results for AI apps not saved:', error));
}

export const snapshotsAllowed = (): Promise<boolean> => isOn(SNAPSHOTS_KEY);

/** Does nothing with the setting off, also when it was turned off during the check. */
export async function shareSnapshots(http: NativeHttp, snapshots: SharedSnapshot[]): Promise<void> {
  for (const snapshot of snapshots) { // one per message: a message has a size limit
    if (!await snapshotsAllowed()) return;
    await http.saveSnapshot(snapshot);
  }
}

interface Setting {
  key: string;
  id: string;
  label: MessageKey;
  hint: MessageKey;
  notDeleted: MessageKey;
  clear(http: NativeHttp): Promise<void>;
}

function settingRow({ key, id, label, hint, notDeleted, clear }: Setting): HTMLElement[] {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = `${id}_enabled`;
  const hintText = document.createElement('p');
  hintText.className = 'sd-settings-hint';
  translateElement(hintText, hint);
  const problem = document.createElement('p');
  problem.id = `${id}_problem`;
  problem.className = 'sd-settings-hint';
  problem.setAttribute('role', 'status');

  input.addEventListener('change', () => {
    problem.textContent = '';
    if (input.checked) {
      chrome.storage.local.set({ [key]: true });
      return;
    }
    // Off means that the kept data is gone too. Off at once, so that no check adds to it.
    chrome.storage.local.set({ [key]: false });
    const http = new NativeHttp();
    void clear(http).catch((error) => {
      problem.textContent = error instanceof OldHostError ? t('network.oldHost') : t(notDeleted as 'settings.checks.notDeleted', { message: String(error?.message ?? '') });
    }).finally(() => http.close());
  });
  void isOn(key).then((on) => { input.checked = on; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && key in changes) input.checked = changes[key].newValue === true;
  });
  return [makeCheckboxRow(label, input), hintText, problem];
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
  section.append(
    heading,
    ...settingRow({
      key: CHECKS_KEY, id: 'settings_share_checks', label: 'settings.checks.enabled', hint: 'settings.checks.hint',
      notDeleted: 'settings.checks.notDeleted', clear: (http) => http.clearChecks(),
    }),
    ...settingRow({
      key: SNAPSHOTS_KEY, id: 'settings_share_snapshots', label: 'settings.snapshots.enabled', hint: 'settings.snapshots.hint',
      notDeleted: 'settings.snapshots.notDeleted', clear: (http) => http.clearSnapshots(),
    }),
    ...settingRow({
      key: ANALYSIS_SHARING_KEY, id: 'settings_share_analysis', label: 'settings.shareAnalysis.enabled', hint: 'settings.shareAnalysis.hint',
      notDeleted: 'settings.shareAnalysis.notDeleted', clear: (http) => http.clearAnalysis(),
    }),
  );
  container.append(section);
}
