// The "Back up and restore" dialog -- SRS FR-2.26 (ROADMAP F18). Opened from
// "Check devices" with devices that have just accepted a login. It reads their
// settings; they can be saved to a file, or compared with one and set back.

import { t } from '../../component/i18n/i18n';
import { DATE_URI, type CheckTarget } from './deviceCheck';
import { downloadText, fileName } from './discoveryExport';
import { NativeHttp } from './nativeHttp';
import type { Account } from './savedAccounts';
import { differences, parseBackup, savedFor, settingsOf, toBackup, type Answers, type DeviceSettings, type Difference } from './settingsBackup';
import { readSetting } from './settingsChange';
import { deviceUrl, element, setupSettingsDialog, type SettingRow, type SettingsDialog } from './settingsDialog';
import { PROFILES_URI } from './videoSetting';

/** `hasProfiles`: not for a recorder, whose profiles belong to the cameras behind it. */
export interface BackupTarget { target: CheckTarget; account: Account; model: string; hasProfiles: boolean }

interface Device extends BackupTarget, Answers { name: string; ip: string; mac: string }

/** Without a difference `text` says why there is nothing to do. */
interface Row extends SettingRow { device: Device; difference?: Difference; text: string }

let dialog: SettingsDialog<Row>;
let devices: Device[] = [];
let reading: AbortController | null = null;
/** After a file was chosen. */
let fileText = (): string => '';
/** Of the file that is being read; another one, or closing, makes it out of date. */
let fileTurn = 0;

const isRead = ({ date, profiles }: Device): boolean => date !== null || profiles !== null;

function renderButtons(isRunning: boolean): void {
  for (const id of ['backup_setting_save', 'backup_setting_load']) element(id).disabled = isRunning || reading !== null || !devices.some(isRead);
}

function save(): void {
  const now = new Date();
  const read = devices.filter(isRead).map((device) => settingsOf({ name: device.name, ip: device.ip, mac: device.mac, model: device.model }, device));
  downloadText(fileName('wisenet-settings', 'json', now), toBackup(read, now), 'application/json');
}

const plainRows = (): Row[] => devices.map((device) => ({ target: device.target, account: device.account, device, text: isRead(device) ? '' : t('check.unreachable') }));

function compare(saved: readonly DeviceSettings[]): Row[] {
  return devices.flatMap((device): Row[] => {
    const row = { target: device.target, account: device.account, device };
    if (!isRead(device)) return [{ ...row, text: t('check.unreachable') }];
    const match = savedFor(device, saved, devices);
    if (match === undefined) return [{ ...row, text: t('backup.notInFile') }];
    const found = differences(match, device);
    return found.length === 0 ? [{ ...row, text: t('backup.same') }] : found.map((difference) => ({ ...row, difference, text: '' }));
  });
}

async function load(file: File): Promise<void> {
  const turn = ++fileTurn;
  dialog.setRows(plainRows()); // also unticks the confirmation
  const saved = file.size > 20e6 ? null : parseBackup(await file.text().catch(() => ''));
  if (turn !== fileTurn) return;
  if (saved === null) fileText = () => t('backup.invalid');
  else {
    const replaced = devices.filter((device) => {
      const match = savedFor(device, saved, devices);
      return match !== undefined && match.mac.toLowerCase() !== device.mac.toLowerCase();
    }).length;
    fileText = () => (replaced === 0 ? file.name : `${file.name} · ${t('backup.replaced', { count: replaced })}`);
  }
  dialog.setRows(saved === null ? plainRows() : compare(saved));
}

function settingText({ difference }: Row): string {
  if (difference === undefined) return '';
  const { setting } = difference;
  return setting.kind === 'time' ? t('backup.time') : `${t('video.profile')} ${setting.name} (${t('bookmark.channel')} ${setting.channel + 1})`;
}

export async function openSettingsBackup(targets: BackupTarget[]): Promise<void> {
  const next = targets.map((target): Device => ({ ...target, name: target.target.name, ip: target.target.ip, mac: target.target.mac, date: null, profiles: null }));
  const current = new AbortController();
  const before = { devices, reading };
  [devices, reading] = [next, current];
  fileTurn++;
  fileText = () => '';
  if (!dialog.open(plainRows().map((row) => ({ ...row, text: '' })), 'backup_setting_confirm')) {
    ({ devices, reading } = before);
    return;
  }
  const http = new NativeHttp();
  const request = ({ target, account }: Device, uri: string) => http.get(deviceUrl(target, uri), account.username, account.password);
  await readSetting(next, DATE_URI, request, current.signal, (device, body) => { device.date = body; });
  // Not a device that has just not answered.
  await readSetting(next.filter(({ date, hasProfiles }) => date !== null && hasProfiles), PROFILES_URI, request, current.signal, (device, body) => { device.profiles = body; });
  http.close();
  if (reading !== current) return; // closed
  reading = null;
  dialog.setRows(plainRows());
}

export function setupSettingsBackup(): void {
  dialog = setupSettingsDialog<Row>({
    prefix: 'backup_setting',
    inputs: [],
    changeOf: ({ difference }) => difference?.change ?? null,
    cellsOf: (row) => [settingText(row), row.difference?.now ?? row.text, row.difference?.saved ?? ''],
    detailOf({ difference, outcome }) {
      if (difference === undefined || difference.change !== null || outcome !== undefined) return '';
      return t(difference.now === '' ? 'video.noProfile' : 'backup.notHere');
    },
    message() {
      if (reading !== null) return t('backup.reading');
      return [t('backup.read', { count: devices.filter(isRead).length, total: devices.length }), fileText()].filter((part) => part !== '').join(' · ');
    },
    notPossibleText: () => t('video.noProfile'),
    onRender: renderButtons,
    // Saved after a change, the file has the new settings.
    onOutcome({ device, difference, outcome }) {
      if (outcome !== undefined && 'body' in outcome) device[difference!.setting.kind === 'time' ? 'date' : 'profiles'] = outcome.body;
    },
    onClosed() {
      reading?.abort();
      reading = null;
      devices = [];
      fileTurn++;
    },
  });
  const file = element('backup_setting_file');
  element('backup_setting_save').addEventListener('click', save);
  element('backup_setting_load').addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = ''; // the same file again is a change too
    if (chosen !== undefined && reading === null) void load(chosen);
  });
}
