// Analysis server (docs/video-analysis/ FR-11, ROADMAP F62): asks the owner's
// `loitering_tracking` server for its cameras and alerts while the window is open.
// Only reads. Extension only: a web page would need the server's permission.

import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { t } from '../../../component/i18n/i18n';
import { addOnvifHistoryEntry } from '../onvifEventHistory';
import { showEventToast } from '../onvifEventToast';
import { state } from '../state';
import { alertsOf, camerasOf, NewAlerts, type ServerAlert, type ServerCamera } from './serverAnswers';

const KEY = 'wisenet-analysis-server';
const PERIOD_MS = 5000;
const RETRY_MS = 30_000;
const CAMERAS_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_ALERTS = 200;

export type ServerState = 'off' | 'connecting' | 'connected' | 'noAnswer' | 'needsLogin' | 'refused';
export interface ServerSettings { address: string; email: string; isOn: boolean }

class LoginError extends Error {
  constructor(readonly state: 'needsLogin' | 'refused') { super(state); }
}

/** One connection to one server; another one begins with Connect. */
interface Connection {
  address: string;
  email: string;
  /** In memory only. */
  password: string;
  token: string;
  cameras: ServerCamera[];
  camerasAt: number;
  news: NewAlerts;
  ending: AbortController;
}

let connection: Connection | null = null;
let current: { state: ServerState; reason: string } = { state: 'off', reason: '' };
let timer = 0;
let listener = (): void => {};

export const serverState = (): { state: ServerState; reason: string; cameras: readonly ServerCamera[] } => ({ ...current, cameras: connection?.cameras ?? [] });
export const onServerChanged = (changed: () => void): void => { listener = changed; };

function setState(next: ServerState, reason = ''): void {
  current = { state: next, reason };
  listener();
}

export function serverSettings(): ServerSettings {
  let kept: any = null;
  try {
    kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch { /* as if nothing was kept */ }
  return { address: typeof kept?.address === 'string' ? kept.address : '', email: typeof kept?.email === 'string' ? kept.email : '', isOn: kept?.isOn === true };
}

function keep(settings: ServerSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch { /* used until the window closes */ }
}

/** A redirect is an error: it could lead the account to another address. */
const ask = ({ address, ending }: Connection, path: string, init: RequestInit = {}): Promise<Response> => fetch(address + path, {
  ...init, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.any([ending.signal, AbortSignal.timeout(TIMEOUT_MS)]),
});

async function login(own: Connection): Promise<void> {
  if (own.email === '' || own.password === '') throw new LoginError('needsLogin');
  const answer = await ask(own, '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: own.email, password: own.password }) });
  if (answer.status >= 400 && answer.status < 500) throw new LoginError('refused');
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  const { accessToken } = await answer.json();
  if (typeof accessToken !== 'string') throw new LoginError('refused');
  own.token = accessToken;
}

/** Logs in when the server wants it: its token is valid for some minutes only. */
async function read(own: Connection, path: string): Promise<unknown> {
  const get = (): Promise<Response> => ask(own, path, own.token === '' ? {} : { headers: { Authorization: `Bearer ${own.token}` } });
  let answer = await get();
  if (answer.status === 401) {
    await login(own);
    answer = await get();
  }
  if (answer.status === 401 || answer.status === 403) throw new LoginError('refused');
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return answer.json();
}

function report(alert: ServerAlert, cameras: readonly ServerCamera[]): void {
  const camera = cameras.find(({ id }) => id === alert.cameraId);
  const what = alert.type === 'LOITERING' ? t('server.loitering') : alert.type;
  const event = t('server.event', { what });
  const source = [camera?.name ?? '', alert.zone, alert.seconds > 0 ? t('server.seconds', { n: alert.seconds }) : ''].filter((part) => part !== '').join(' · ');
  const device = camera?.address || camera?.name || alert.cameraId;
  addOnvifHistoryEntry({ at: new Date(alert.at), device, event, source, topic: `server/${alert.type}` });
  // A popup stands over the video: only for the camera that is shown there.
  const { enabled, durationSec } = getOnvifToastSettings();
  if (enabled && camera !== undefined && camera.address !== '' && camera.address === (state.getSelectedPlayer() as any)?.hostname) showEventToast({ title: event, message: source, tone: 'warn', durationMs: durationSec * 1000 });
}

async function poll(own: Connection): Promise<void> {
  let wait = PERIOD_MS;
  try {
    const alerts = own.news.take(alertsOf(await read(own, `/api/alerts?limit=${MAX_ALERTS}`)));
    const isUnknown = alerts.some(({ cameraId }) => !own.cameras.some(({ id }) => id === cameraId));
    if (isUnknown || performance.now() - own.camerasAt >= CAMERAS_MS) {
      // Without the names an alert is still one.
      const cameras = await read(own, '/api/cameras').then(camerasOf, (error) => { if (alerts.length === 0) throw error; return own.cameras; });
      if (connection !== own) return;
      [own.cameras, own.camerasAt] = [cameras, performance.now()];
    }
    if (connection !== own) return;
    alerts.forEach((alert) => report(alert, own.cameras));
    setState('connected');
  } catch (error) {
    if (connection !== own) return;
    if (error instanceof LoginError) {
      setState(error.state); // not tried again by itself: it could lock the account
      return;
    }
    setState('noAnswer', String((error as Error)?.message ?? error));
    wait = RETRY_MS;
  }
  timer = window.setTimeout(() => void poll(own), wait);
}

function end(): void {
  window.clearTimeout(timer);
  connection?.ending.abort();
  connection = null;
}

/** `address` is one of serverAddress(). */
export function connectServer(address: string, email: string, password: string): void {
  end();
  keep({ address, email, isOn: true });
  const own = connection = { address, email, password, token: '', cameras: [], camerasAt: -Infinity, news: new NewAlerts(), ending: new AbortController() };
  setState('connecting');
  void poll(own);
}

export function disconnectServer(): void {
  end();
  keep({ ...serverSettings(), isOn: false });
  setState('off');
}
