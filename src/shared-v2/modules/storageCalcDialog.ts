// The "Storage calculator" dialog -- SRS FR-2.27 (ROADMAP F47). Opened from "Check devices"; reads the
// video profiles of the cameras that accepted the login, and changes nothing.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { setupDialog, type DialogController } from './dialog';
import { NativeHttp } from './nativeHttp';
import { readSetting } from './settingsChange';
import { deviceUrl, element } from './settingsDialog';
import { daysOn, gbPerDay, readPlan, streamsOf } from './storageCalc';
import type { VideoTarget } from './videoSettingDialog';
import { parseProfiles, PROFILES_URI, videoText, type VideoProfile } from './videoSetting';

interface Device extends VideoTarget { profiles: VideoProfile[] | null }

const INPUTS = ['hours', 'days', 'disk', 'others', 'othersRate'] as const;

let dialog: DialogController;
let devices: Device[] = [];
let reading: AbortController | null = null;

const shown = (value: number): string => value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 2 : value < 100 ? 1 : 0 });
const sizeText = (gigabytes: number): string => (gigabytes >= 1000 ? `${shown(gigabytes / 1000)} TB` : `${shown(gigabytes)} GB`);

function fillProfiles(): void {
  const select = element<HTMLSelectElement>('storage_calc_profile');
  const before = select.value;
  const names = new Map(devices.flatMap(({ profiles }) => (profiles ?? []).filter(({ name }) => name !== '').map(({ name }): [string, string] => [name.toLowerCase(), name])));
  select.replaceChildren(select.options[0], ...[...names].sort(([a], [b]) => a.localeCompare(b)).map(([key, name]) => new Option(name, key)));
  select.value = names.has(before) ? before : '';
}

function render(): void {
  const plan = readPlan(Object.fromEntries(INPUTS.map((name) => [name, element(`storage_calc_${name}`).value])) as Record<typeof INPUTS[number], string>);
  const name = element('storage_calc_profile').value;
  let [count, rate, unknown] = [0, 0, 0];
  const rows = devices.flatMap(({ target, profiles }) => {
    const streams = streamsOf(profiles ?? [], name);
    const cells = streams.map((stream) => {
      if (stream.rate === null) unknown++;
      else [count, rate] = [count + 1, rate + stream.rate];
      return [target.name, target.ip, String(stream.channel + 1), stream.profile === null ? '' : [stream.profile.name, videoText(stream.profile)].join(': '),
        stream.rate === null || plan === null ? '' : shown(gbPerDay(stream.rate, plan.hours))];
    });
    if (cells.length > 0) return cells;
    if (reading === null) unknown++;
    return [[target.name, target.ip, '', reading !== null ? '' : profiles === null ? t('check.unreachable') : t('video.noProfile'), '']];
  });
  element('storage_calc_table').querySelector('tbody')!.replaceChildren(...rows.map((cells) => {
    const row = document.createElement('tr');
    row.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
    return row;
  }));
  element('storage_calc_table').hidden = rows.length === 0;

  const result = element('storage_calc_result');
  if (reading !== null) result.textContent = t('video.reading');
  else if (plan === null) result.textContent = t('storage.invalid');
  else {
    count += plan.others;
    rate += plan.others * plan.othersRate;
    const perDay = gbPerDay(rate, plan.hours);
    result.textContent = (count === 0 ? [t('storage.nothing')] : [
      t('storage.total', { n: count, rate: shown(rate / 1000), day: shown(perDay) }),
      ...(plan.days === null ? [] : [t('storage.need', { days: plan.days, size: sizeText(perDay * plan.days) })]),
      ...(plan.disk === null ? [] : [t('storage.fit', { days: daysOn(plan.disk, perDay), size: sizeText(plan.disk * 1000) })]),
    ]).concat(unknown > 0 && count > 0 ? [t('storage.unknown', { n: unknown })] : []).join(' ');
  }
}

export async function openStorageCalc(targets: VideoTarget[]): Promise<void> {
  reading?.abort();
  devices = targets.map(({ target, account }) => ({ target, account, profiles: null }));
  const current = new AbortController();
  reading = targets.length > 0 ? current : null;
  fillProfiles();
  render();
  dialog.open(element(targets.length > 0 ? 'storage_calc_days' : 'storage_calc_others'));
  if (targets.length === 0) return;
  const http = new NativeHttp();
  await readSetting(devices, PROFILES_URI, ({ target, account }, uri) => http.get(deviceUrl(target, uri), account.username, account.password), current.signal, (device, body) => {
    device.profiles = body === null ? null : parseProfiles(body);
  });
  http.close();
  if (reading !== current) return; // closed
  reading = null;
  fillProfiles();
  render();
}

export function setupStorageCalc(): void {
  dialog = setupDialog('storage_calc_modal', () => {
    reading?.abort();
    reading = null;
    devices = [];
  });
  element('storage_calc_form').addEventListener('input', render);
  element('storage_calc_form').addEventListener('submit', (event) => event.preventDefault());
  onLocaleChanged(() => { if (dialog.isOpen()) render(); });
}
