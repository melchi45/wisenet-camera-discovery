// What this program can read of a device, and a report that can be passed on -- SRS FR-2.28 (ROADMAP F43). DOM-free.
//
// The report has the shape of the answers and not what stands in them: names, addresses, accounts and
// serial numbers can be in any text. So every text becomes its kind, except for the fields of SAFE_FIELDS.

import { DATE_URI, DEVICE_INFO_URI, parseBody, parseClock, parseRecording, parseStorage, RECORDING_URI, SNAPSHOT_URI, STORAGE_URI, text, type HttpAnswer } from './deviceCheck';
import { parseFisheyeLensView } from './fisheyeLens';
import { parseProfiles, PROFILES_URI } from './videoSetting';

export type CheckId = 'deviceinfo' | 'date' | 'storage' | 'recording' | 'profiles' | 'snapshot' | 'events' | 'attributes' | 'fisheye';
export type State = 'ok' | 'partial' | 'unreadable' | 'refused' | 'noAnswer' | 'notAsked';

interface Judged { state: 'ok' | 'partial' | 'unreadable'; missing: string[] }
interface Check {
  id: CheckId;
  uri: string;
  /** Devices without it are fine. */
  isOptional?: true;
  /** As it is asked elsewhere in this program. The snapshot is binary, the event status is asked without `Accept`. */
  how: 'json' | 'plain' | 'binary';
  judge(body: string): Judged;
}

const judged = (isRead: boolean, missing: string[] = []): Judged => ({ state: !isRead ? 'unreadable' : missing.length > 0 ? 'partial' : 'ok', missing });
const without = (fields: Record<string, unknown>): string[] => Object.entries(fields).filter(([, value]) => value === undefined || value === '').map(([name]) => name);

const readFisheye = (body: string): boolean => {
  const answer = parseBody(body);
  return Object.keys(answer).length > 0 && Object.values(parseFisheyeLensView(answer)).some((value) => value !== undefined && value !== null);
};

/** The device information first, alone: a wrong password is tried once. */
export const CHECKS: readonly Check[] = [
  { id: 'deviceinfo', uri: DEVICE_INFO_URI, how: 'json', judge(body) {
    const { Model, FirmwareVersion, SerialNumber } = parseBody(body);
    const missing = without({ Model: text(Model), FirmwareVersion: text(FirmwareVersion), SerialNumber: text(SerialNumber) });
    return judged(missing.length < 3, missing);
  } },
  { id: 'date', uri: DATE_URI, how: 'json', judge: (body) => judged(parseClock(body, 0) !== undefined, without({ SyncType: text(parseBody(body).SyncType) })) },
  { id: 'storage', uri: STORAGE_URI, how: 'json', judge(body) {
    const storages = parseStorage(body);
    return judged(storages !== undefined, storages?.some(({ used }) => used === undefined) ? ['TotalSpace / UsedSpace'] : []);
  } },
  { id: 'recording', uri: RECORDING_URI, how: 'json', judge: (body) => judged(parseRecording(body) !== undefined) },
  { id: 'profiles', uri: PROFILES_URI, how: 'json', judge(body) {
    const profiles = parseProfiles(body);
    return judged(profiles.length > 0, [...new Set(profiles.flatMap(({ name: Name, EncodingType, Resolution, FrameRate, Bitrate }) => without({ Name, EncodingType, Resolution, FrameRate, Bitrate })))]);
  } },
  { id: 'snapshot', uri: SNAPSHOT_URI, how: 'binary', judge: (body) => judged(body.startsWith('/9j/')) }, // base64 of FF D8 FF
  { id: 'events', uri: '/stw-cgi/eventstatus.cgi?msubmenu=eventstatus&action=check', how: 'plain', judge: (body) => judged(/^(Channel\.\d+\.[\w.-]+|AlarmInput\.\d+)=(true|false)\s*$/im.test(body)) },
  { id: 'attributes', uri: '/stw-cgi/attributes.cgi', how: 'json', judge: (body) => judged(/<attribute\s+name="/.test(body) || Object.keys(parseBody(body)).length > 0) },
  { id: 'fisheye', uri: '/stw-cgi/image.cgi?msubmenu=fisheyelens&action=view', how: 'json', isOptional: true, judge: (body) => judged(readFisheye(body)) },
];

export interface CheckResult { id: CheckId; isOptional: boolean; state: State; code?: number; missing: string[]; form?: string; bytes?: number; shape?: unknown }

/** Words of the camera and no free text. */
const SAFE_FIELDS = new Set(['Model', 'FirmwareVersion', 'EncodingType', 'Resolution', 'FrameRate', 'Bitrate', 'SyncType', 'NormalMode', 'EventMode', 'Status', 'Type', 'Channel', 'Profile', 'Enable']);
const SAFE_VALUE = /^[\w .:+-]{1,40}$/;
/** An address has the form of a version or word too. */
const ADDRESS = /\d+\.\d+\.\d+\.\d+|(?:[0-9a-f]{2}[:-]){3}|[0-9a-f]{12}/i;
const MAX_KEYS = 300;
const MAX_DEPTH = 8;

function kindOf(value: unknown, field: string): string {
  if (value === null) return 'null';
  if (typeof value !== 'string') return SAFE_FIELDS.has(field) ? String(value) : typeof value;
  if (value === '') return 'empty';
  if (SAFE_FIELDS.has(field) && SAFE_VALUE.test(value) && (field === 'FirmwareVersion' || !ADDRESS.test(value))) return value;
  if (/^(true|false)$/i.test(value)) return 'text: boolean';
  if (/^-?\d+(\.\d+)?$/.test(value)) return 'text: number';
  if (/^\d{4}-\d{1,2}-\d{1,2}[ T]\d{1,2}:\d{2}:\d{2}/.test(value)) return 'text: date and time';
  return 'text';
}

/** The same key with a number in it once: `Channel.3.Profile.1.Name` -> `Channel.#.Profile.#.Name`. */
const nameOf = (key: string): string => (/^[A-Za-z][\w.-]{0,80}$/.test(key) ? key.replace(/(^|\.)\d+(?=\.|$)/g, '$1#') : '(another name)');

/** Two shapes of the same thing in one: different kinds stand beside each other. */
function merge(a: unknown, b: unknown): unknown {
  if (a === undefined) return b;
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null && !Array.isArray(a) && !Array.isArray(b)) {
    const merged: Record<string, unknown> = { ...a };
    for (const [key, value] of Object.entries(b)) merged[key] = merge(merged[key], value);
    return merged;
  }
  if (typeof a === 'string' && typeof b === 'string') return a.split(' | ').includes(b) || a.length > 120 ? a : `${a} | ${b}`;
  return a;
}

export function shapeOf(value: unknown, field = '', depth = 0): unknown {
  if (typeof value !== 'object' || value === null) return kindOf(value, field);
  if (depth >= MAX_DEPTH) return '…';
  if (Array.isArray(value)) return value.length === 0 ? [] : [value.slice(0, MAX_KEYS).map((one) => shapeOf(one, field, depth + 1)).reduce(merge), `× ${value.length}`];
  const shape: Record<string, unknown> = {};
  for (const [key, one] of Object.entries(value).slice(0, MAX_KEYS)) {
    const name = nameOf(key);
    shape[name] = merge(shape[name], shapeOf(one, name.split('.').at(-1), depth + 1));
  }
  return shape;
}

/** Names of the functions in the XML of attributes.cgi, without their values. */
const attributeNames = (body: string): string[] => [...new Set([...body.matchAll(/<attribute\s+name="([A-Za-z][\w.-]{0,60})"/g)].map((match) => match[1]))].sort().slice(0, MAX_KEYS);

export function resultOf({ id, how, isOptional, judge }: Check, answer: HttpAnswer | null): CheckResult {
  const base = { id, isOptional: isOptional === true, missing: [] };
  if (answer === null) return { ...base, state: 'noAnswer' };
  if (answer.status !== 200) return { ...base, state: 'refused', code: answer.status };
  const { body } = answer;
  const { state, missing } = judge(body);
  if (how === 'binary') return { ...base, state, form: state === 'ok' ? 'JPEG' : 'other', bytes: Math.floor(body.length * 3 / 4) };
  const isXml = /^\s*<(\?xml|\w)/.test(body);
  const isJson = /^\s*[[{]/.test(body);
  const values = isXml ? {} : parseBody(body);
  return {
    ...base, state, missing, bytes: body.length,
    form: body.trim() === '' ? 'empty' : isXml ? 'XML' : isJson ? 'JSON' : Object.keys(values).length > 0 ? 'lines' : 'other',
    shape: isXml ? { attributes: attributeNames(body) } : id === 'attributes' ? { names: Object.keys(values).map(nameOf).slice(0, MAX_KEYS) } : shapeOf(values),
  };
}

/** The login was good a moment ago. Going on could lock the account. */
export const isLoginRefused = ({ state, code }: CheckResult): boolean => state === 'refused' && (code === 401 || code === 490);

/** One after the other: a device answers as it would in daily use. */
export async function checkCompatibility(
  request: (uri: string, how: Check['how']) => Promise<HttpAnswer>, signal: AbortSignal, onResult: (results: CheckResult[]) => void, timeoutMs = 10_000,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  let isStopped = false;
  for (const check of CHECKS) {
    if (signal.aborted) break;
    if (isStopped) results.push({ id: check.id, isOptional: check.isOptional === true, state: 'notAsked', missing: [] });
    else {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
      const result = resultOf(check, await Promise.race([request(check.uri, check.how).catch(() => null), late]));
      clearTimeout(timer);
      if (signal.aborted) break;
      results.push(result);
      isStopped = isLoginRefused(result) || (check.id === 'deviceinfo' && result.state === 'noAnswer');
    }
    onResult(results);
  }
  return results;
}

export function toReport(results: readonly CheckResult[], { model, firmware, program, now }: { model: string; firmware: string; program: string; now: Date }): string {
  const plain = (value: string): string => (SAFE_VALUE.test(value) ? value : '');
  return JSON.stringify({
    kind: 'wisenet-compatibility', version: 1, program, date: now.toISOString().slice(0, 10), model: plain(model), firmware: plain(firmware),
    checks: results.map(({ isOptional: _isOptional, ...result }) => ({ ...result, ...(result.missing.length === 0 ? { missing: undefined } : {}) })),
  }, null, 1);
}
