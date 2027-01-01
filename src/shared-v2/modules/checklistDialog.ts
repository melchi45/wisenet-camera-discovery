// The "Checklist" dialog -- SRS FR-2.33 (ROADMAP F53): per listed camera what was checked on site, by whom and
// when. The rules are in checklist.ts; discovery.ts puts it into the installation report.

import { getLocale, onLocaleChanged, t } from '../../component/i18n/i18n';
import { CHECK_ITEMS, checklistKey, emptyChecklist, filled, isUsed, lastMark, marked, noted, parseChecklists, serializeChecklists, stateOf, type CheckItem, type Checklist, type Checklists } from './checklist';
import type { CheckTarget } from './deviceCheck';
import { lastCheckOf } from './deviceCheckDialog';
import { setupDialog, type DialogController } from './dialog';
import { findDeviceDetails } from './installationReport';

const STORAGE_KEY = 'wisenet-checklists';
const NAME_KEY = 'wisenet-checklist-by';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let listed: () => CheckTarget[] = () => [];
let lists: Checklists = new Map();
let isNotKept = false;
/** The devices of the open dialog, in the order of the list. */
let targets: CheckTarget[] = [];

const listOf = (target: { mac: string; ip: string }): Checklist => lists.get(checklistKey(target)) ?? emptyChecklist();

function store(): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeChecklists(lists));
    isNotKept = false;
  } catch {
    isNotKept = true;
  }
}

const timeText = (at: number): string => new Date(at).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' });
const madeBy = ({ by, at }: { by: string; at: number }): string => [by, timeText(at)].filter((part) => part !== '').join(', ');

/** For the report: one line per item, and who looked last. Undefined when nobody used it for this device. */
export function checklistText(target: { mac: string; ip: string }): { lines: string[]; state: ReturnType<typeof stateOf>; note: string } | undefined {
  const list = listOf(target);
  if (!isUsed(list)) return undefined;
  const last = lastMark(list);
  return {
    lines: [
      ...CHECK_ITEMS.map((item) => `${t(`checklist.${item}`)}: ${list.marks[item] === undefined ? '–' : t(list.marks[item]!.state === 'ok' ? 'check.ok' : 'checklist.problem')}`),
      ...(last === null ? [] : [madeBy(last)]),
    ],
    state: stateOf(list), note: list.note,
  };
}

function renderMessage(): void {
  const states = targets.map((target) => stateOf(listOf(target)));
  byId('checklist_message').textContent = isNotKept ? t('saved.storageFailed')
    : t('checklist.summary', { done: states.filter((state) => state === 'done').length, total: states.length, problems: states.filter((state) => state === 'problem').length });
}

function renderMarks(row: HTMLTableRowElement, target: CheckTarget): void {
  const list = listOf(target);
  row.dataset.state = stateOf(list);
  row.querySelectorAll('select').forEach((select) => {
    const mark = list.marks[select.dataset.item as CheckItem];
    select.value = mark?.state ?? '';
    select.dataset.state = select.value;
    select.title = mark === undefined ? '' : mark.auto === true ? `${t('check.button')}, ${timeText(mark.at)}` : madeBy(mark);
  });
  const last = lastMark(list);
  row.querySelector('.checklist-by')!.textContent = last === null ? '' : madeBy(last);
}

function rowOf(target: CheckTarget, withPicture: boolean): HTMLTableRowElement {
  const row = document.createElement('tr');
  const update = (next: Checklist): void => {
    lists.set(checklistKey(target), next);
    store();
    renderMarks(row, target);
    renderMessage();
  };
  row.insertCell().textContent = target.name;
  row.insertCell().textContent = target.ip;
  if (withPicture) {
    const picture = findDeviceDetails(target.ip, target.mac)?.snapshot;
    row.insertCell().append(...(picture === undefined ? [] : [Object.assign(document.createElement('img'), { src: picture, alt: target.name })]));
  }
  for (const item of CHECK_ITEMS) {
    const select = document.createElement('select');
    select.dataset.item = item;
    select.setAttribute('aria-label', `${target.name} ${t(`checklist.${item}`)}`);
    select.append(new Option('–', ''), new Option(t('check.ok'), 'ok'), new Option(t('checklist.problem'), 'problem'));
    select.addEventListener('change', () => update(marked(listOf(target), item, select.value === '' ? null : select.value as 'ok' | 'problem', byId<HTMLInputElement>('checklist_by').value, Date.now())));
    row.insertCell().append(select);
  }
  row.insertCell().className = 'checklist-by';
  const note = Object.assign(document.createElement('input'), { type: 'text', maxLength: 500, value: listOf(target).note });
  note.setAttribute('aria-label', `${target.name} ${t('saved.note')}`);
  note.addEventListener('change', () => update(noted(listOf(target), note.value)));
  row.insertCell().append(note);
  renderMarks(row, target);
  return row;
}

function render(): void {
  const withPicture = targets.some(({ ip, mac }) => findDeviceDetails(ip, mac)?.snapshot !== undefined);
  byId('checklist_picture_column').hidden = !withPicture;
  byId('checklist_table').querySelector('tbody')!.replaceChildren(...targets.map((target) => rowOf(target, withPicture)));
  renderMessage();
}

function open(): void {
  targets = listed();
  let isChanged = false;
  for (const target of targets) {
    const before = listOf(target);
    const now = filled(before, lastCheckOf(target), Date.now());
    if (now === before) continue;
    lists.set(checklistKey(target), now);
    isChanged = true;
  }
  if (isChanged) store();
  render();
  dialog.open(byId('checklist_by'));
}

export function setupChecklist(listedDevices: () => CheckTarget[]): void {
  listed = listedDevices;
  dialog = setupDialog('checklist_modal');
  const by = byId<HTMLInputElement>('checklist_by');
  try {
    lists = parseChecklists(localStorage.getItem(STORAGE_KEY));
    by.value = localStorage.getItem(NAME_KEY) ?? '';
  } catch { /* storage blocked */ }
  by.addEventListener('change', () => { try { localStorage.setItem(NAME_KEY, by.value.trim()); } catch { /* storage blocked */ } });
  byId('discovery_checklist').addEventListener('click', open);
  byId('checklist_clear').addEventListener('click', () => {
    if (!window.confirm(t('checklist.clearAsk', { count: targets.length }))) return;
    targets.forEach((target) => lists.delete(checklistKey(target)));
    store();
    render();
  });
  onLocaleChanged(() => { if (dialog.isOpen()) render(); });
}
