// The "Video settings" dialog -- SRS FR-2.25 (ROADMAP F23). Opened from "Check
// devices" with devices that have just accepted a login. It reads their
// profiles first; the user chooses one by its name, as numbers differ by model.

import { t } from '../../component/i18n/i18n';
import type { CheckTarget } from './deviceCheck';
import { NativeHttp } from './nativeHttp';
import type { Account } from './savedAccounts';
import { readSetting } from './settingsChange';
import { deviceUrl, element, setupSettingsDialog, type SettingRow, type SettingsDialog } from './settingsDialog';
import { parseProfiles, parseVideoValues, PROFILES_URI, VIDEO_FIELDS, videoSetting, videoText, type VideoProfile, type VideoValues } from './videoSetting';

export interface VideoTarget { target: CheckTarget; account: Account }

interface Device extends VideoTarget { profiles: VideoProfile[] | null }

interface Row extends SettingRow { answered: boolean; profile?: VideoProfile }

const FIELD_IDS = { EncodingType: 'video_setting_codec', Resolution: 'video_setting_resolution', FrameRate: 'video_setting_fps', Bitrate: 'video_setting_bitrate' } as const;

let dialog: SettingsDialog<Row>;
let devices: Device[] = [];
/** While the profiles are read. */
let reading: AbortController | null = null;

const keyOf = (name: string): string => name.toLowerCase();
const chosenName = (): string => element('video_setting_profile').value;
const values = (): VideoValues | null => parseVideoValues(Object.fromEntries(VIDEO_FIELDS.map((field) => [field, element(FIELD_IDS[field]).value])) as Record<typeof VIDEO_FIELDS[number], string>);

/** One row per channel that has the chosen profile, and one for each device without it. */
function rowsOf(): Row[] {
  return devices.flatMap(({ target, account, profiles }): Row[] => {
    const found = (profiles ?? []).filter(({ name }) => chosenName() !== '' && keyOf(name) === chosenName());
    return found.length === 0 ? [{ target, account, answered: profiles !== null }] : found.map((profile) => ({ target, account, answered: true, profile }));
  });
}

function fillProfiles(): void {
  const names = new Map<string, { name: string; count: number }>();
  for (const { profiles } of devices) {
    for (const key of new Set((profiles ?? []).map(({ name }) => keyOf(name)))) {
      if (key === '') continue;
      const known = names.get(key);
      if (known !== undefined) known.count++;
      else names.set(key, { name: profiles!.find(({ name }) => keyOf(name) === key)!.name, count: 1 });
    }
  }
  const select = element<HTMLSelectElement>('video_setting_profile');
  select.replaceChildren(select.options[0], ...[...names].sort(([, a], [, b]) => b.count - a.count).map(([key, { name, count }]) => new Option(`${name} (${count})`, key)));
  select.value = '';
  const sizes = new Set(devices.flatMap(({ profiles }) => (profiles ?? []).map(({ Resolution }) => Resolution)).filter((size) => /^\d+x\d+$/.test(size)));
  const pixels = (size: string): number => size.split('x').map(Number).reduce((a, b) => a * b);
  element('video_setting_sizes').replaceChildren(...[...sizes].sort((a, b) => pixels(b) - pixels(a)).map((size) => new Option(size, size)));
}

function message(): string {
  if (reading !== null) return t('video.reading');
  if (devices.length > 0 && devices.every(({ profiles }) => (profiles ?? []).length === 0)) return t('video.none');
  return values() === null ? t('video.invalid') : '';
}

export async function openVideoSetting(targets: VideoTarget[]): Promise<void> {
  devices = targets.map(({ target, account }) => ({ target, account, profiles: null }));
  VIDEO_FIELDS.forEach((field) => { element(FIELD_IDS[field]).value = ''; });
  fillProfiles();
  const current = new AbortController();
  reading = current;
  if (!dialog.open([], 'video_setting_profile')) {
    reading = null;
    return;
  }
  const http = new NativeHttp();
  await readSetting(devices, PROFILES_URI, ({ target, account }, uri) => http.get(deviceUrl(target, uri), account.username, account.password), current.signal, (device, body) => {
    device.profiles = body === null ? null : parseProfiles(body);
  });
  http.close();
  if (reading !== current) return; // closed
  reading = null;
  fillProfiles();
  dialog.setRows(rowsOf());
}

export function setupVideoSetting(): void {
  const select = element('video_setting_profile');
  // Before the shared listener, which renders the rows.
  select.addEventListener('input', () => dialog.setRows(rowsOf()));
  dialog = setupSettingsDialog<Row>({
    prefix: 'video_setting',
    inputs: ['video_setting_profile', ...Object.values(FIELD_IDS)],
    isInputEnabled: () => reading === null,
    changeOf({ profile }) {
      const chosen = values();
      return profile === undefined || chosen === null || Object.keys(chosen).length === 0 ? null : videoSetting(profile, chosen);
    },
    cellsOf({ answered, profile }) {
      if (profile === undefined) return ['', answered ? (chosenName() === '' ? '' : t('video.noProfile')) : t('check.unreachable'), ''];
      return [String(profile.channel + 1), videoText(profile), videoText({ ...profile, ...values() })];
    },
    // The device can have changed more than was asked for, or less.
    detailOf({ outcome, profile }) {
      if (outcome === undefined || !('body' in outcome) || profile === undefined) return '';
      const now = parseProfiles(outcome.body).find((one) => one.channel === profile.channel && one.profile === profile.profile);
      return now === undefined ? '' : videoText(now);
    },
    message,
    notPossibleText: () => t('video.noProfile'),
    onClosed() {
      reading?.abort();
      reading = null;
      devices = [];
    },
  });
}
