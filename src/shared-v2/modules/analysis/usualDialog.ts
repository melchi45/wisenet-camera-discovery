// The "Usual times" dialog (docs/video-analysis/ FR-12), extension only: what is usual at
// each hour for a camera, and the hours of the last days that were not.

import { getLocale, onLocaleChanged, t } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { cameraName, openSeenSearch } from '../recording/recordingsDialog';
import { GROUPS, hourOf, UsualTimes, type Group, type Tally } from './usual';
import { groupText, rateText, readCounts, verdictText } from './usualStore';

const LIST_MS = 7 * 86_400_000;
/** A Monday, for the names of the days. */
const MONDAY = Date.UTC(2027, 0, 4);

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let tallies: Tally[] = [];
let failure = '';
let isCounting: () => boolean = () => false;

const dayName = (day: number): string => new Date(MONDAY + day * 86_400_000).toLocaleDateString(getLocale(), { weekday: 'short', timeZone: 'UTC' });
const clock = (hour: number): string => new Date(2027, 0, 4, hour).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });

function renderChoices(): void {
  const cameras = [...new Set(tallies.map(({ camera }) => camera))].map((camera) => [camera, cameraName(camera)]).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  for (const [id, options] of [['usual_camera', cameras], ['usual_group', GROUPS.map((group) => [group, groupText(group)])]] as const) {
    const select = byId<HTMLSelectElement>(id);
    const before = select.value;
    select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
    if (options.some(([value]) => value === before)) select.value = before;
  }
}

function render(): void {
  if (!dialog.isOpen()) return;
  const camera = byId<HTMLSelectElement>('usual_camera').value;
  const group = byId<HTMLSelectElement>('usual_group').value as Group;
  const times = new UsualTimes(tallies);
  byId('usual_message').textContent = [failure, isCounting() ? '' : t('usual.off'), failure === '' && camera === '' ? t('usual.noCamera') : ''].filter((text) => text !== '').join('\n');
  byId('usual_known').hidden = camera === '';
  if (camera === '') return;

  byId('usual_week').textContent = `${dayName(0)} – ${dayName(4)}`;
  byId('usual_weekend').textContent = `${dayName(5)} – ${dayName(6)}`;
  const hours = Array.from({ length: 24 }, (_, hour) => [false, true].map((weekend) => times.at(camera, group, weekend, hour)));
  const most = Math.max(1, ...hours.flat().map((usual) => usual?.rate ?? 0));
  byId<HTMLTableElement>('usual_table').tBodies[0].replaceChildren(...hours.map((kinds, hour) => {
    const row = document.createElement('tr');
    row.append(Object.assign(document.createElement('th'), { scope: 'row', textContent: clock(hour) }));
    for (const usual of kinds) {
      const cell = row.insertCell();
      cell.textContent = usual === null ? '–' : rateText(usual.rate);
      if (usual === null) continue;
      cell.title = t('seen.days', { n: usual.days });
      cell.style.setProperty('--share', `${Math.round(usual.rate / most * 100)}%`);
    }
    return row;
  }));

  const now = Date.now();
  const found = times.unusual(camera, now - LIST_MS, hourOf(now));
  byId('usual_none').hidden = found.length > 0;
  byId('usual_list').replaceChildren(...found.map(({ group: kind, hour, usual, verdict }) => {
    const line = document.createElement('li');
    const search = Object.assign(document.createElement('button'), { type: 'button', textContent: t('seen.search') });
    search.addEventListener('click', () => {
      dialog.close();
      openSeenSearch({ camera, at: new Date(hour.from) });
    });
    line.append(`${new Date(hour.from).toLocaleString(getLocale(), { weekday: 'short', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${verdictText(verdict, kind, hour.count, usual.rate * hour.watched)} `, search);
    return line;
  }));
}

async function open(): Promise<void> {
  tallies = [];
  failure = '';
  dialog.open(byId('usual_camera'));
  try {
    tallies = await readCounts();
  } catch (error) {
    failure = String((error as Error)?.message ?? error);
  }
  renderChoices();
  render();
}

export function setupUsualDialog(counting: () => boolean, tell: { get(): boolean; set(on: boolean): void }): void {
  isCounting = counting;
  dialog = setupDialog('usual_modal', () => { tallies = []; });
  byId('analysis_usual').addEventListener('click', () => void open());
  const input = byId<HTMLInputElement>('usual_tell');
  input.checked = tell.get();
  input.addEventListener('change', () => tell.set(input.checked));
  for (const id of ['usual_camera', 'usual_group']) byId(id).addEventListener('change', render);
  onLocaleChanged(() => {
    if (!dialog.isOpen()) return;
    renderChoices();
    render();
  });
}
