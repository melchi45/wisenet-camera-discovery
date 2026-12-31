// Recording (docs/recording/ FR-10), extension only: "Check a recording" in the
// Tools tab. The files are read in this page and go nowhere.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { NativeHttp } from '../nativeHttp';
import { checkEvidence, EVIDENCE_ENDING, fingerprintOf, parseEvidence, type CheckResult } from './evidence';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

type Shown = { text: () => string; tone: 'good' | 'bad' | '' };
let shown: Shown = { text: () => '', tone: '' };
/** Raised by each check: an older one does not write over a newer one. */
let run = 0;

function show(next: Shown): void {
  shown = next;
  render();
}

function render(): void {
  const line = byId('evidence_state');
  line.textContent = shown.text();
  line.dataset.tone = shown.tone;
}

const timeText = (value: string): string => (Number.isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString());

/** What the page knew about the recording. */
function detailsText(details: Record<string, unknown>): string {
  const lines: [string, string][] = [
    [t('device.address'), String(details.address ?? '')], [t('multi.channel', { channel: '' }).trim(), String(details.channel ?? '')], [t('device.model'), String(details.model ?? '')],
    [t('device.serial'), String(details.serialNumber ?? '')], ['MAC', String(details.macAddress ?? '')],
    ...([['recording.from', 'startedAt'], ['recording.to', 'endedAt'], ['evidence.cameraTime', 'cameraTime'], ['evidence.rangeStart', 'rangeStart'], ['evidence.rangeEnd', 'rangeEnd']] as const).map(([key, name]): [string, string] => [t(key), timeText(String(details[name] ?? ''))]),
  ];
  return lines.filter(([, value]) => value !== '').map(([label, value]) => `${label}: ${value}`).join(' · ');
}

/** Is it the key of this computer? null when the host does not tell. */
async function isOwnKey(publicKey: string): Promise<boolean | null> {
  const http = new NativeHttp();
  try {
    return (await http.evidenceKey()) === publicKey;
  } catch {
    return null;
  } finally {
    http.close();
  }
}

function resultOf({ isSigned, files, evidence }: CheckResult, fingerprint: string, isOwn: boolean | null): Shown {
  const changed = files.filter(({ result }) => result === 'changed').map(({ name }) => name);
  const missing = files.filter(({ result }) => result === 'missing').map(({ name }) => name);
  const { details, recording, signedAt } = evidence.signed;
  return {
    tone: isSigned && changed.length + missing.length === 0 ? 'good' : 'bad',
    text: () => {
      const few = (names: string[]): string => names.slice(0, 5).join(', ') + (names.length > 5 ? ` … (${names.length})` : '');
      const lines = !isSigned ? [t('evidence.badSignature')]
        : [
          ...(changed.length > 0 ? [t('evidence.changed', { files: few(changed) })] : []),
          ...(missing.length > 0 ? [t('evidence.missing', { files: few(missing) })] : []),
          ...(changed.length + missing.length === 0 ? [t('evidence.same', { file: recording })] : []),
          t(isOwn === true ? 'evidence.ownKey' : 'evidence.otherKey', { key: fingerprint, time: timeText(signedAt) }),
          detailsText(details),
        ];
      return lines.join('\n');
    },
  };
}

async function check(files: File[]): Promise<void> {
  const own = ++run;
  const evidenceFile = files.find(({ name }) => name.endsWith(EVIDENCE_ENDING));
  const evidence = evidenceFile === undefined || evidenceFile.size > 64 * 1024 ** 2 ? null : parseEvidence(await evidenceFile.text());
  if (own !== run) return;
  if (evidence === null) {
    show({ text: () => t('evidence.none'), tone: 'bad' });
    return;
  }
  const progress = (part: number): void => { if (own === run) show({ text: () => t('evidence.checking', { percent: Math.floor(part * 100) }), tone: '' }); };
  progress(0);
  try {
    const result = await checkEvidence(evidence, files, progress);
    const [fingerprint, isOwn] = result.isSigned ? [await fingerprintOf(evidence.publicKey), await isOwnKey(evidence.publicKey)] : ['', null];
    if (own === run) show(resultOf(result, fingerprint, isOwn));
  } catch (error) { // a file that went away
    if (own === run) show({ text: () => String((error as Error)?.message ?? error), tone: 'bad' });
  }
}

export function setupEvidenceCheck(): void {
  const input = byId<HTMLInputElement>('evidence_files');
  byId('evidence_check').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.value = ''; // the same files again
    if (files.length > 0) void check(files);
  });
  onLocaleChanged(render);
}
