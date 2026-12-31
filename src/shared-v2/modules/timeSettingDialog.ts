// The "Set time" dialog -- SRS FR-2.24 (ROADMAP F14). Opened from "Check
// devices" with devices that have just accepted a login.

import { t } from '../../component/i18n/i18n';
import { parseClock, type CheckTarget, type ClockState } from './deviceCheck';
import { clockText } from './deviceCheckDialog';
import { element, setupSettingsDialog, type SettingRow, type SettingsDialog } from './settingsDialog';
import { ntpSetting, parseServers, pcTimeSetting } from './timeSetting';

export interface TimeTarget extends SettingRow { clock: ClockState }

let dialog: SettingsDialog<TimeTarget>;

const usesNtp = (): boolean => element('time_setting_ntp').checked;
const servers = (): string[] | null => parseServers(element('time_setting_servers').value);

function newSetting(): string {
  if (!usesNtp()) return `Manual, ${t('time.pc')}`;
  const list = servers();
  return list === null ? '' : `NTP (${list.join(', ')})`;
}

export function openTimeSetting(targets: TimeTarget[]): void {
  dialog.open(targets, usesNtp() ? 'time_setting_servers' : 'time_setting_pc');
}

/** `changed`: a device's clock after a change. */
export function setupTimeSetting(changed: (target: CheckTarget, clock: ClockState) => void): void {
  dialog = setupSettingsDialog({
    prefix: 'time_setting',
    inputs: ['time_setting_ntp', 'time_setting_pc', 'time_setting_servers'],
    isInputEnabled: (id) => id !== 'time_setting_servers' || usesNtp(),
    changeOf() {
      const list = servers();
      return usesNtp() ? list && ntpSetting(list) : pcTimeSetting();
    },
    cellsOf: ({ clock }) => [clockText(clock), newSetting()],
    message: () => (usesNtp() && servers() === null ? t('time.invalid') : ''),
    notPossibleText: () => t('time.notPossible'),
    onOutcome({ target, outcome }) {
      const clock = outcome !== undefined && 'body' in outcome ? parseClock(outcome.body, Date.now()) : undefined;
      if (clock !== undefined) changed(target, clock);
    },
  });
}
