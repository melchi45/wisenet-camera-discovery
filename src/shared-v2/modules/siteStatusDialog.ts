// The "Device status" dialog -- SRS FR-2.21 (ROADMAP F13): the listed devices
// with a saved account, read again every few minutes while it is open.
// Extension only, as "Check devices". The rules are in siteStatus.ts.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { formatOffset, SNAPSHOT_URI, type CheckResult, type CheckTarget, type Snapshot } from './deviceCheck';
import { clockText, itemText, recordingText, resultText, storageText } from './deviceCheckDialog';
import { deviceUrl } from './settingsDialog';
import { setupDialog, type DialogController } from './dialog';
import { NativeHttp } from './nativeHttp';
import { OldHostError } from './networkTest';
import { featuresOf, keepReferences, keptReferences, pictureProblems, referenceOf, type PictureFeatures, type PictureProblem, type PictureReference } from './pictureCheck';
import { accountKey, savedAccounts, type Account } from './savedAccounts';
import { readSite, SiteStatus, type DeviceState, type Level, type Problem } from './siteStatus';
import { readPicture } from './snapshot';

declare var IS_EXTENSION: boolean;

const INTERVAL_KEY = 'wisenet-status-interval';
const MINUTES = [1, 5, 10, 30];
const PICTURES_KEY = 'wisenet-status-pictures';

let dialog: DialogController;
let listedDevices: () => CheckTarget[] = () => [];
let site = new SiteStatus();
/** The order of the list, by MAC address. */
let keys: string[] = [];
let withoutAccount = 0;
let notAsked = 0;
let checkedAt: Date | null = null;
let run: { controller: AbortController; http: NativeHttp } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The floor plan (FR-2.32) shows the state too, while it is open. */
let follower: (() => void) | null = null;

/** FR-2.30, by MAC address, while the dialog is open. `before`: old enough to have changed. */
interface Picture { features: PictureFeatures; takenAt: number; small: string; problems: PictureProblem[]; before: PictureFeatures | null }
/** A camera can give the same snapshot twice within seconds. */
const MIN_AGE_MS = 30_000;
const pictures = new Map<string, Picture>();
let references = new Map<string, PictureReference>();
let hasNoRoom = false;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function problemText(problem: Problem): string {
  switch (problem.kind) {
    case 'storage': return t('site.storageProblem', { status: [problem.type, problem.status].filter((part) => part !== '').join(' ') });
    case 'clock': return t('site.clockProblem', { offset: formatOffset(problem.offsetSeconds) });
    case 'picture': return t(`picture.${problem.picture}`);
    default: return resultText(problem.result).text;
  }
}

/** With the date when it is not today. */
function timeText(time: number): string {
  const date = new Date(time);
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString() : date.toLocaleString();
}

function rowOf({ target, result, condition, since, answeredAt }: DeviceState): HTMLTableRowElement {
  const row = document.createElement('tr');
  row.dataset.level = condition.level;
  const readings = result.state === 'ok' ? result.readings : null;
  const cells = [
    target.name, target.ip, condition.level === 'ok' ? t('check.ok') : condition.problems.map(problemText).join(', '), timeText(since),
    ...(readings === null ? ['', '', ''] : [itemText(readings.storage, storageText), itemText(readings.recording, recordingText), itemText(readings.clock, clockText)]),
    answeredAt === null ? '' : timeText(answeredAt),
  ];
  cells.forEach((text) => { row.insertCell().textContent = text; });
  row.cells[2].title = resultText(result).title;
  if (withPictures()) row.insertCell().append(...pictureCell(accountKey(target.mac), target.name, result));
  return row;
}

const withPictures = (): boolean => byId<HTMLInputElement>('site_status_pictures').checked;

function pictureCell(key: string, name: string, result: CheckResult): (Node | string)[] {
  const picture = pictures.get(key);
  if (picture === undefined) {
    const snapshot = result.state === 'ok' ? result.readings.snapshot : undefined;
    return [snapshot === undefined ? '' : snapshot.state === 'oldHost' ? t('network.oldHost') : snapshot.state === 'noAnswer' ? t('check.unreachable') : t('check.unavailable')];
  }
  const image = Object.assign(document.createElement('img'), { src: picture.small, alt: name });
  const accept = Object.assign(document.createElement('button'), { type: 'button', textContent: t('picture.accept'), title: t('picture.acceptTitle') });
  accept.dataset.accept = key;
  accept.addEventListener('click', () => {
    acceptPictures([key]);
    // The table was made anew.
    Array.from(document.querySelectorAll<HTMLElement>('#site_status_table [data-accept]')).find(({ dataset }) => dataset.accept === key)?.focus();
  });
  const reference = references.get(key);
  const line = document.createElement('div');
  line.textContent = reference === undefined ? t('picture.noReference') : t('picture.reference', { time: timeText(reference.at) });
  return [image, line, accept];
}

function judge(key: string): PictureProblem[] {
  const picture = pictures.get(key);
  if (picture === undefined) return [];
  picture.problems = pictureProblems(picture.features, references.get(key) ?? null, picture.before);
  return picture.problems;
}

function acceptPictures(chosen: readonly string[]): void {
  for (const key of chosen) {
    const picture = pictures.get(key);
    if (picture !== undefined) references.set(key, referenceOf(picture.features, Date.now()));
  }
  hasNoRoom = !keepReferences(references);
  for (const key of chosen) {
    const device = site.devices.get(key);
    if (device !== undefined) site.update(key, device.target, device.result, Date.now(), judge(key));
  }
  render();
}

/** A picture with a problem is no good example; its own button can still take it. */
const acceptable = (): string[] => [...pictures].filter(([key, { problems }]) => !references.has(key) && problems.length === 0).map(([key]) => key);

function render(): void {
  document.querySelector('#site_status_table tbody')!.replaceChildren(...site.sorted(keys).map(rowOf));
  const lines = [
    keys.length === 0 ? t('site.none') : t('site.summary', { ok: site.count('ok'), attention: site.count('attention'), down: site.count('down') }),
    keys.length > 0 && withoutAccount > 0 ? t('site.withoutAccount', { count: withoutAccount }) : '',
    notAsked > 0 ? t('accountCheck.bulk', { count: notAsked }) : '',
    hasNoRoom ? t('picture.noRoom') : '',
    run !== null ? t('check.running') : checkedAt === null ? '' : t('site.checked', { time: timeText(checkedAt.getTime()) }),
  ];
  byId('site_status_message').textContent = lines.filter((line) => line !== '').join(' · ');
  byId<HTMLButtonElement>('site_status_now').disabled = run !== null || keys.length === 0;
  for (const id of ['site_status_picture_column', 'site_status_picture_hint', 'site_status_accept']) byId(id).hidden = !withPictures();
  byId<HTMLInputElement>('site_status_pictures').disabled = run !== null; // a round has pictures of all devices, or of none
  byId<HTMLButtonElement>('site_status_accept').disabled = acceptable().length === 0;
  follower?.();
}

const isWatched = (): boolean => dialog.isOpen() || follower !== null;

const interval = (): number => Number(byId<HTMLSelectElement>('site_status_interval').value) * 60000;

function plan(): void {
  clearTimeout(timer);
  // After many refusals in a row somebody has to look first.
  if (isWatched() && run === null && notAsked === 0 && keys.length > 0) timer = setTimeout(() => void check(), interval());
}

async function check(): Promise<void> {
  if (run !== null) return;
  clearTimeout(timer);
  // Read anew each time: devices come, get another address, and get an account.
  const listed = new Map<string, CheckTarget>();
  withoutAccount = 0;
  listedDevices().forEach((target) => {
    const key = accountKey(target.mac);
    // A refused one is not asked again, but stays in the table.
    if (savedAccounts.has(key) || savedAccounts.isRefused(key) || savedAccounts.isLocked(key)) listed.set(key, target);
    else withoutAccount += 1;
  });
  keys = [...listed.keys()];
  site.keep(keys);
  [...pictures.keys()].filter((key) => !keys.includes(key)).forEach((key) => pictures.delete(key));
  notAsked = 0;
  if (keys.length === 0) return render();

  const current = { controller: new AbortController(), http: new NativeHttp() };
  run = current;
  render();
  const accounts = new Map<CheckTarget, Account>();
  await Promise.all([...listed].map(async ([key, target]) => {
    const account = await savedAccounts.get(key);
    if (account !== null) accounts.set(target, account);
    else if (run === current) site.update(key, target, { state: savedAccounts.isLocked(key) ? 'locked' : savedAccounts.isRefused(key) ? 'login' : 'noAccount' }, Date.now());
  }));
  const refusals: Promise<unknown>[] = [];
  const takePicture = async (target: CheckTarget): Promise<Snapshot> => {
    const { username, password } = accounts.get(target)!;
    const key = accountKey(target.mac);
    try {
      const answer = await current.http.getBinary(deviceUrl(target, SNAPSHOT_URI), username, password);
      const picture = answer.status === 200 ? await readPicture(answer.body) : undefined;
      if (run !== current) return { state: 'noAnswer' };
      if (picture === undefined) return { state: 'unavailable' };
      const last = pictures.get(key);
      const now = Date.now();
      const before = last === undefined ? null : now - last.takenAt >= MIN_AGE_MS ? last.features : last.before;
      pictures.set(key, { features: featuresOf(picture.gray), takenAt: now, small: picture.small, problems: [], before });
      return { state: 'ok', value: '' };
    } catch (error) {
      return { state: error instanceof OldHostError ? 'oldHost' : 'noAnswer' };
    }
  };
  const left = await readSite(
    accounts, (target, uri, { username, password }) => current.http.get(deviceUrl(target, uri), username, password), current.controller.signal,
    (target, status) => refusals.push(savedAccounts.loginFailed(target.mac, status)),
    (target, result) => {
      if (run !== current) return; // the dialog was closed
      const key = accountKey(target.mac);
      const isFinal = result.state !== 'waiting' && result.state !== 'running' && result.state !== 'stopped';
      // An old picture says nothing about a device that does not answer, or whose new one is late.
      if (isFinal && (result.state !== 'ok' || result.readings.snapshot?.state !== 'ok')) pictures.delete(key);
      site.update(key, target, result, Date.now(), isFinal ? judge(key) : []);
      render();
    },
    withPictures() ? takePicture : undefined,
  );
  current.http.close();
  await Promise.allSettled(refusals);
  if (run !== current) return;
  run = null;
  notAsked = left;
  checkedAt = new Date();
  render();
  plan();
}

function onClosed(): void {
  clearTimeout(timer);
  const stopped = run;
  run = null;
  stopped?.controller.abort();
  stopped?.http.close();
  pictures.clear();
}

function begin(): void {
  site = new SiteStatus();
  checkedAt = null;
  references = keptReferences();
  hasNoRoom = false;
  void check();
}

/** Reads the devices again and again as the dialog does, until unfollowSiteStatus(). Nothing outside the extension. */
export function followSiteStatus(changed: () => void): void {
  if (dialog === undefined) return;
  follower = changed;
  begin();
}

export function unfollowSiteStatus(): void {
  if (follower === null) return;
  follower = null;
  onClosed();
}

/** Null when nothing is known about the device. */
export function statusOf(mac: string): { level: Level; text: string } | null {
  const device = site.devices.get(accountKey(mac));
  if (device === undefined || accountKey(mac) === '') return null;
  const { level, problems } = device.condition;
  return { level, text: level === 'ok' ? t('check.ok') : problems.map(problemText).join(', ') };
}

/** `listed`: the rows the discovery list shows now. */
export function setupSiteStatus(listed: () => CheckTarget[]): void {
  if (!IS_EXTENSION) return; // the button stays hidden
  listedDevices = listed;
  dialog = setupDialog('site_status_modal', onClosed);
  const select = byId<HTMLSelectElement>('site_status_interval');
  const fillIntervals = (): void => {
    const chosen = select.value === '' ? Number(localStorage.getItem(INTERVAL_KEY)) : Number(select.value);
    select.replaceChildren(...MINUTES.map((minutes) => new Option(t('site.minutes', { count: minutes }), String(minutes))));
    select.value = String(MINUTES.includes(chosen) ? chosen : 5);
  };
  fillIntervals();
  select.addEventListener('change', () => {
    localStorage.setItem(INTERVAL_KEY, select.value);
    plan();
  });
  const pictureBox = byId<HTMLInputElement>('site_status_pictures');
  pictureBox.checked = localStorage.getItem(PICTURES_KEY) === 'true';
  pictureBox.addEventListener('change', () => {
    localStorage.setItem(PICTURES_KEY, String(pictureBox.checked));
    pictures.clear();
    site.devices.forEach((device, key) => site.update(key, device.target, device.result, Date.now()));
    render();
    if (pictureBox.checked) void check();
  });
  byId('site_status_accept').addEventListener('click', () => acceptPictures(acceptable()));
  const opener = byId('discovery_status');
  opener.hidden = false;
  opener.addEventListener('click', () => {
    dialog.open(byId('site_status_now'));
    begin();
  });
  byId('site_status_now').addEventListener('click', () => void check());
  onLocaleChanged(() => {
    fillIntervals();
    render();
  });
}
