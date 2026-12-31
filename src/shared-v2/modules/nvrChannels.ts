// The channels of a recorder in the discovery list -- SRS FR-2.23 (ROADMAP
// F16). Read when its row is opened, with one login; discovery.ts plays one.

import { onLocaleChanged, t, type MessageKey } from '../../component/i18n/i18n';
import type { NativeSunapiClient } from '../../common/scripts/nativeSunapiClient';
import { channelCount, isLoginRefused } from './multiView';
import type { ConnectionTarget } from './multiViewDialog';
import { savedAccounts } from './savedAccounts';
import { loginToDevice } from './sunapiLogin';

declare var IS_EXTENSION: boolean;

type Row = string[];
export interface Channel { number: number; name: string }
type Reading = { state: 'reading' } | { state: 'failed'; key: MessageKey } | { state: 'ok'; channels: Channel[] };

/** `DEVICE_TYPE.RECORDER` of src/sunapi/protocol.ts. */
const RECORDER = 3;

/** `type`: what the device told in the discovery, if it did. Else its name has to
 *  do, as for a saved device: Wisenet's recorders are XRN-, PRN-, QRN-, SRN-,
 *  HRX-, SRD- and TRM- models. */
export const isRecorder = (type: unknown, name: unknown): boolean => type === RECORDER || /^(?:[A-Z]R[ND]|HRX|TRM)-\d/i.test(String(name ?? '').trim());

/** `sources`: of `media.cgi` `videosource`, from 0. A recorder may name fewer than it has. */
export function channelsOf(attributes: unknown, sources: unknown): Channel[] {
  const listed: any[] = Array.isArray(sources) ? sources : [];
  return Array.from({ length: channelCount(attributes, listed.length) }, (_, index) => {
    const name = listed.find((source) => Number(source?.Channel) === index)?.Name;
    return { number: index + 1, name: typeof name === 'string' ? name.trim() : '' };
  });
}

/** By IP address: the opened recorders. */
const opened = new Map<string, Reading>();
let targetOf: (row: Row) => ConnectionTarget;
let playChannel: (row: Row, channel: number) => void;
let onRead: () => void = () => {};

export const isOpened = (ip: string): boolean => opened.has(ip);

/** Of an opened recorder, once they are known. */
export function readChannels(ip: string): Channel[] {
  const reading = opened.get(ip);
  return reading?.state === 'ok' ? reading.channels : [];
}

async function read(row: Row): Promise<Reading> {
  const field = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  const saved = await savedAccounts.get(row[2]);
  const { username, password } = saved ?? { username: field('username'), password: field('password') };
  if (username === '' || password === '') return { state: 'failed', key: 'account.none' };
  const { host, port, https } = targetOf(row);
  let native: NativeSunapiClient | null = null;
  try {
    const manager = new SunapiManager();
    const attributes = await loginToDevice(manager, {
      ClientIPAddress: '127.0.0.1', hostname: host, cameraIp: '', port, user: username, username, password,
      deviceType: 'nvr', serverType: 'grunt', proxy: false, debug: false, async: true, protocol: https ? 'https' : 'http',
    } as any, IS_EXTENSION && https, { get: () => native, set: (client) => { native = client; } });
    // The number of channels alone is enough to play one.
    const sources = await manager.getVideoSource().catch(() => []);
    return { state: 'ok', channels: channelsOf(attributes, sources) };
  } catch (error) {
    const errorCode = (error as { errorCode?: unknown } | null)?.errorCode;
    if (!isLoginRefused(errorCode)) return { state: 'failed', key: 'multi.failed' };
    if (saved !== null) await savedAccounts.loginFailed(row[2], errorCode);
    return { state: 'failed', key: 'multi.refused' };
  } finally {
    (native as NativeSunapiClient | null)?.close();
  }
}

function content(row: Row, reading: Reading): (Node | string)[] {
  if (reading.state === 'reading') return [t('multi.connecting')];
  if (reading.state === 'failed') return [t(reading.key)];
  if (reading.channels.length === 0) return [t('nvr.none')];
  return reading.channels.map(({ number, name }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nvr-channel';
    button.textContent = name === '' || name === String(number) ? String(number) : `${number} ${name}`;
    button.title = t('nvr.play', { channel: number });
    button.addEventListener('click', () => playChannel(row, number));
    return button;
  });
}

/** Puts the channels below the recorder's row, or takes them away. In place: a
 *  new table would lose the selected row. */
export function renderChannelRow(tr: HTMLTableRowElement, row: Row): void {
  if (tr.nextElementSibling?.classList.contains('channel-row')) tr.nextElementSibling.remove();
  const reading = opened.get(row[1]);
  tr.querySelector('.row-channels')?.setAttribute('aria-expanded', String(reading !== undefined));
  if (reading === undefined) return;
  const line = document.createElement('tr');
  line.className = 'channel-row';
  line.dataset.ip = row[1];
  const cell = line.insertCell();
  cell.colSpan = tr.cells.length;
  cell.append(...content(row, reading));
  tr.after(line);
}

/** Opens or closes a recorder. One that failed is asked again when it is opened anew. */
export async function toggleChannels(tr: HTMLTableRowElement, row: Row): Promise<void> {
  const ip = row[1];
  const show = (): void => {
    const now = Array.from(document.querySelectorAll<HTMLTableRowElement>('#datatable tbody tr:not(.channel-row)')).find((one) => one.cells[1].textContent === ip);
    if (now !== undefined) renderChannelRow(now, row);
    onRead();
  };
  if (opened.delete(ip)) {
    renderChannelRow(tr, row);
    onRead();
    return;
  }
  const reading: Reading = { state: 'reading' };
  opened.set(ip, reading);
  show();
  const result = await read(row);
  if (opened.get(ip) !== reading) return; // closed meanwhile
  opened.set(ip, result);
  show();
}

export function setupNvrChannels(options: { targetOf: typeof targetOf; play: typeof playChannel; onRead: () => void; rowOf: (tr: HTMLTableRowElement) => Row }): void {
  ({ targetOf, play: playChannel, onRead } = options);
  onLocaleChanged(() => document.querySelectorAll<HTMLTableRowElement>('#datatable tbody tr:not(.channel-row)').forEach((tr) => {
    const row = options.rowOf(tr);
    if (opened.has(row[1])) renderChannelRow(tr, row);
  }));
}
