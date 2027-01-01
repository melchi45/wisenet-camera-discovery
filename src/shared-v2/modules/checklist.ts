// Installation checklist -- SRS FR-2.33 (ROADMAP F53). DOM-free: the marks of each camera, what a device
// check (FR-2.15) already tells, and how they are stored. checklistDialog.ts shows them.

import type { CheckResult } from './deviceCheck';
import { conditionOf } from './siteStatus';

export const CHECK_ITEMS = ['view', 'focus', 'recording', 'time', 'network'] as const;
export type CheckItem = typeof CHECK_ITEMS[number];
/** `auto`: from the device check, nobody looked. */
export interface Mark { state: 'ok' | 'problem'; at: number; by: string; auto?: true }
export interface Checklist { marks: Partial<Record<CheckItem, Mark>>; note: string }
/** By MAC address, or IP address when that is unknown. */
export type Checklists = Map<string, Checklist>;

const MAX_DEVICES = 5000;
const MAX_NAME = 60;
const MAX_NOTE = 500;

export const checklistKey = ({ mac, ip }: { mac: string; ip: string }): string => (mac === '' ? ip : mac.toUpperCase());
export const emptyChecklist = (): Checklist => ({ marks: {}, note: '' });
const isEmpty = ({ marks, note }: Checklist): boolean => note === '' && Object.keys(marks).length === 0;

/** Undefined leaves the item as it is: a camera without a card may be recorded by a recorder. */
export function marksOfCheck(result: CheckResult | undefined): Partial<Record<CheckItem, Mark['state']>> {
  if (result?.state === 'unreachable') return { network: 'problem' };
  if (result?.state !== 'ok') return {};
  const { storage, recording, clock } = result.readings;
  const { problems } = conditionOf(result);
  const marks: Partial<Record<CheckItem, Mark['state']>> = { network: 'ok' };
  if (clock.state === 'ok') marks.time = problems.some(({ kind }) => kind === 'clock') ? 'problem' : 'ok';
  if (problems.some(({ kind }) => kind === 'storage')) marks.recording = 'problem';
  else if (storage.state === 'ok' && storage.value.length > 0 && recording.state === 'ok'
    && recording.value.some(({ normal, event }) => [normal, event].some((one) => one !== '' && !/^(none|off|false)$/i.test(one)))) marks.recording = 'ok';
  return marks;
}

/** The list with the device check's marks, where nobody set one. The same one when nothing changed. */
export function filled(list: Checklist, result: CheckResult | undefined, now: number): Checklist {
  const marks = { ...list.marks };
  let isChanged = false;
  for (const [item, state] of Object.entries(marksOfCheck(result)) as [CheckItem, Mark['state']][]) {
    const before = marks[item];
    if (before !== undefined && (before.auto !== true || before.state === state)) continue;
    marks[item] = { state, at: now, by: '', auto: true };
    isChanged = true;
  }
  return isChanged ? { ...list, marks } : list;
}

/** `state` null takes the mark away. */
export function marked(list: Checklist, item: CheckItem, state: Mark['state'] | null, by: string, now: number): Checklist {
  const marks = { ...list.marks };
  if (state === null) delete marks[item];
  else marks[item] = { state, at: now, by: by.trim().slice(0, MAX_NAME) };
  return { ...list, marks };
}

export const noted = (list: Checklist, note: string): Checklist => ({ ...list, note: note.trim().slice(0, MAX_NOTE) });

/** `done`: every item is OK. */
export function stateOf({ marks }: Checklist): 'done' | 'problem' | 'open' {
  const states = CHECK_ITEMS.map((item) => marks[item]?.state);
  return states.includes('problem') ? 'problem' : states.every((state) => state === 'ok') ? 'done' : 'open';
}

/** Whether somebody, and not only the device check, wrote something. */
export const isUsed = ({ marks, note }: Checklist): boolean => note !== '' || Object.values(marks).some((mark) => mark.auto !== true);

/** The latest mark that somebody made. */
export function lastMark({ marks }: Checklist): Mark | null {
  return Object.values(marks).filter((mark) => mark.auto !== true).reduce<Mark | null>((last, mark) => (last === null || mark.at > last.at ? mark : last), null);
}

export const serializeChecklists = (lists: Checklists): string => JSON.stringify({ version: 1, devices: Object.fromEntries([...lists].filter(([, list]) => !isEmpty(list)).slice(-MAX_DEVICES)) });

/** Empty when it is damaged. */
export function parseChecklists(text: string | null): Checklists {
  const lists: Checklists = new Map();
  try {
    for (const [key, one] of Object.entries<any>(JSON.parse(text ?? 'null')?.devices ?? {})) {
      const list = noted(emptyChecklist(), typeof one?.note === 'string' ? one.note : '');
      for (const item of CHECK_ITEMS) {
        const mark = one?.marks?.[item];
        if ((mark?.state !== 'ok' && mark?.state !== 'problem') || !Number.isFinite(mark.at)) continue;
        list.marks[item] = { state: mark.state, at: mark.at, by: typeof mark.by === 'string' ? mark.by.slice(0, MAX_NAME) : '', ...(mark.auto === true ? { auto: true } : {}) };
      }
      if (!isEmpty(list)) lists.set(key, list);
    }
  } catch { /* damaged */ }
  return lists;
}
