// The "Standard settings" dialog -- SRS FR-2.29 (ROADMAP F44). Opened from "Check devices" with devices
// that have just accepted a login. Shows what differs from the standard, and sets it after a confirmation.

import { onLocaleChanged, t, translateAttribute, type MessageKey } from '../../component/i18n/i18n';
import { DATE_URI } from './deviceCheck';
import { NativeHttp } from './nativeHttp';
import type { Answers, Difference } from './settingsBackup';
import type { BackupTarget } from './settingsBackupDialog';
import { readSetting } from './settingsChange';
import { deviceUrl, element, setupSettingsDialog, type SettingRow, type SettingsDialog } from './settingsDialog';
import { MAX_PROFILES, problemOf, readStandard, standardDifferences, standardFrom, type Standard, type StandardProfile } from './standardSettings';
import { PROFILES_URI } from './videoSetting';

interface Device extends BackupTarget, Answers {}
/** Without a difference `text` says why there is nothing to do. */
interface Row extends SettingRow { device: Device; difference?: Difference; text: string }

const KEY = 'wisenet-standard-settings';
const SERVERS = 'standard_servers';
const FROM = 'standard_from';
const FIELDS: { field: keyof StandardProfile; label: MessageKey; maxLength: number }[] = [
  { field: 'name', label: 'standard.name', maxLength: 64 },
  { field: 'EncodingType', label: 'video.codec', maxLength: 0 },
  { field: 'Resolution', label: 'video.resolution', maxLength: 11 },
  { field: 'FrameRate', label: 'video.frameRate', maxLength: 3 },
  { field: 'Bitrate', label: 'video.bitrate', maxLength: 6 },
];
const idOf = (i: number, field: string): string => `standard_${i}_${field}`;
const profileIds = Array.from({ length: MAX_PROFILES }, (_, i) => FIELDS.map(({ field }) => idOf(i, field))).flat();

let dialog: SettingsDialog<Row>;
let devices: Device[] = [];
let reading: AbortController | null = null;

const isRead = ({ date, profiles }: Device): boolean => date !== null || profiles !== null;

const typed = (): Standard => ({
  servers: element(SERVERS).value,
  profiles: Array.from({ length: MAX_PROFILES }, (_, i) => Object.fromEntries(FIELDS.map(({ field }) => [field, element(idOf(i, field)).value])) as StandardProfile),
});

function fill({ servers, profiles }: Standard): void {
  element(SERVERS).value = servers;
  profiles.forEach((profile, i) => FIELDS.forEach(({ field }) => { element(idOf(i, field)).value = profile[field]; }));
}

function rowsOf(): Row[] {
  const standard = typed();
  const canCompare = reading === null && problemOf(standard) === null;
  return devices.flatMap((device): Row[] => {
    const row = { target: device.target, account: device.account, device };
    if (!canCompare || !isRead(device)) return [{ ...row, text: reading === null && !isRead(device) ? t('check.unreachable') : '' }];
    const found = standardDifferences(standard, device);
    return found.length === 0 ? [{ ...row, text: t('backup.same') }] : found.map((difference) => ({ ...row, difference, text: '' }));
  });
}

function onEdit(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(typed()));
  } catch { /* until the window closes */ }
  dialog.setRows(rowsOf());
}

function fillDevices(): void {
  const select = element<HTMLSelectElement>(FROM);
  select.replaceChildren(select.options[0], ...devices.flatMap((device, i) => (isRead(device) ? [new Option(`${device.target.name} (${device.target.ip})`, String(i))] : [])));
  select.value = '';
}

function settingText({ difference }: Row): string {
  if (difference === undefined) return '';
  const { setting, now } = difference;
  if (setting.kind === 'time') return t('backup.time');
  return now === '' ? `${t('video.profile')} ${setting.name}` : `${t('video.profile')} ${setting.name} (${t('bookmark.channel')} ${setting.channel + 1})`;
}

function message(): string {
  if (reading !== null) return t('backup.reading');
  const problem = problemOf(typed());
  if (problem === 'empty') return t('standard.empty');
  if (problem === 'servers') return t('time.invalid');
  if (problem !== null) return t('standard.invalidProfile', { n: problem });
  const read = devices.filter(isRead);
  const differ = read.filter((device) => standardDifferences(typed(), device).length > 0).length;
  return [t('backup.read', { count: read.length, total: devices.length }), t('standard.differ', { count: differ, total: read.length })].join(' · ');
}

export async function openStandardSettings(targets: BackupTarget[]): Promise<void> {
  const next = targets.map((target): Device => ({ ...target, date: null, profiles: null }));
  const current = new AbortController();
  const before = { devices, reading };
  [devices, reading] = [next, current];
  if (!dialog.open(rowsOf(), SERVERS)) {
    ({ devices, reading } = before);
    return;
  }
  fillDevices();
  const http = new NativeHttp();
  const request = ({ target, account }: Device, uri: string) => http.get(deviceUrl(target, uri), account.username, account.password);
  await readSetting(next, DATE_URI, request, current.signal, (device, body) => { device.date = body; });
  // Not a device that has just not answered.
  await readSetting(next.filter(({ date, hasProfiles }) => date !== null && hasProfiles), PROFILES_URI, request, current.signal, (device, body) => { device.profiles = body; });
  http.close();
  if (reading !== current) return; // closed
  reading = null;
  fillDevices();
  dialog.setRows(rowsOf());
}

function makeProfileRows(): void {
  const body = element('standard_profiles').querySelector('tbody')!;
  const codec = (): HTMLSelectElement => {
    const select = document.createElement('select');
    select.append(new Option('', ''), new Option('H.264', 'H264'), new Option('H.265', 'H265'));
    return select;
  };
  for (let i = 0; i < MAX_PROFILES; i++) {
    const line = document.createElement('tr');
    for (const { field, label, maxLength } of FIELDS) {
      const input = field === 'EncodingType' ? codec() : Object.assign(document.createElement('input'), { type: 'text', maxLength });
      input.id = idOf(i, field);
      translateAttribute(input, 'aria-label', label);
      line.insertCell().append(input);
    }
    body.append(line);
  }
}

export function setupStandardSettings(): void {
  makeProfileRows();
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(KEY);
  } catch { /* nothing kept */ }
  fill(readStandard(kept));
  // Before the shared listeners, which render the rows.
  element(FROM).addEventListener('input', () => {
    const device = devices[Number(element(FROM).value || NaN)];
    if (device === undefined) return;
    fill(standardFrom(device));
    element(FROM).value = ''; // what is typed next is no longer that of the device
    onEdit();
  });
  for (const id of [SERVERS, ...profileIds]) element(id).addEventListener('input', onEdit);
  dialog = setupSettingsDialog<Row>({
    prefix: 'standard',
    inputs: [FROM, SERVERS, ...profileIds],
    isInputEnabled: (id) => id !== FROM || reading === null,
    changeOf: ({ difference }) => difference?.change ?? null,
    cellsOf: (row) => [settingText(row), row.difference?.now ?? row.text, row.difference?.saved ?? ''],
    detailOf({ difference, outcome }) {
      if (difference === undefined || difference.change !== null || outcome !== undefined) return '';
      return t(difference.setting.kind === 'profile' ? 'video.noProfile' : 'backup.notHere');
    },
    message,
    notPossibleText: () => t('video.noProfile'),
    onOutcome({ device, difference, outcome }) {
      if (outcome !== undefined && 'body' in outcome) device[difference!.setting.kind === 'time' ? 'date' : 'profiles'] = outcome.body;
    },
    onClosed() {
      reading?.abort();
      reading = null;
      devices = [];
    },
  });
  onLocaleChanged(fillDevices);
}
