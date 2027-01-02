// Live video of another vendor's camera (docs/onvif-live/, ROADMAP F52), extension only:
// signs in over ONVIF, lists the camera's streams and plays one in a player of its own.
// The page's player and its controls are for Wisenet cameras and stay as they are.

import { createRtspTransportFactory } from '../../common/scripts/nativeWebSocketTransport';
import { onLocaleChanged, t, type MessageKey } from '../../component/i18n/i18n';
import type { OnvifDevice } from '../../nodejs/onvifDiscovery';
import type { OnvifProfile } from '../../chrome-extension/native-host/onvifMedia';
import { setupDialog, type DialogController } from './dialog';
import { NativeHttp } from './nativeHttp';
import { setupTilePlayer } from './playerEvents';

/** A camera can wait for its next key frame. */
const PICTURE_MS = 20_000;

const PROBLEMS: Record<string, MessageKey> = {
  refused: 'multi.refused', noAnswer: 'check.unreachable', unsupported: 'onvifLive.unsupported', basic: 'onvifLive.basic', notFound: 'onvifLive.notFound', noVideo: 'onvifLive.noVideo',
};

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const input = (id: string): HTMLInputElement => byId<HTMLInputElement>(id);

let dialog: DialogController | null = null;
let device: OnvifDevice | null = null;
let http: NativeHttp | null = null;
let profiles: OnvifProfile[] = [];
/** The one that signed in. */
let account = { username: '', password: '' };
let player: any = null;
let hasSound = false;
let timer = 0;
/** Raised by each start and stop: an older answer is not for it. */
let run = 0;
let message: { text: () => string; isBad: boolean } = { text: () => '', isBad: false };

function tell(text: () => string, isBad = false): void {
  message = { text, isBad };
  byId('onvif_live_message').textContent = text();
  byId('onvif_live_message').dataset.tone = isBad ? 'bad' : '';
}

function tellProblem(problem: string, detail: string): void {
  console.warn('[onvifLive]', problem, detail);
  tell(() => (PROBLEMS[problem] === undefined ? t('onvifLive.failed', { reason: detail }) : t(PROBLEMS[problem])), true);
}

/** "Main · H265 · 2560×1440 · 25 fps"; the lens where there are several. */
function streamText({ name, encoding, width, height, fps, source }: OnvifProfile): string {
  const hasSources = new Set(profiles.map((one) => one.source)).size > 1;
  return [name, hasSources ? source : '', encoding, width > 0 ? `${width}×${height}` : '', fps > 0 ? `${fps} fps` : ''].filter((part) => part !== '').join(' · ');
}

function renderStreams(): void {
  byId('onvif_live_streams').hidden = profiles.length === 0;
  byId<HTMLButtonElement>('onvif_live_stop').disabled = player === null;
  byId<HTMLButtonElement>('onvif_live_sound').disabled = player === null;
  byId('onvif_live_sound').setAttribute('aria-pressed', String(hasSound));
}

function stop(): void {
  run += 1;
  window.clearTimeout(timer);
  hasSound = false;
  if (player !== null) {
    const ended = player;
    player = null;
    try { ended.stop(); } catch { /* it had not begun */ }
    ended.remove();
  }
  renderStreams();
}

function play(): void {
  const profile = profiles[Number(byId<HTMLSelectElement>('onvif_live_stream').value)];
  if (profile === undefined || device === null) return;
  stop();
  const own = run;
  const fail = (problem: string, detail: string): void => {
    if (own !== run) return;
    stop(); // also so that the player doesn't connect, and sign in, again
    tellProblem(problem, detail);
  };
  const made: any = document.createElement('rtsp-over-websocket');
  // The address and the profile are for the player's own requests only: the host asks for `profile.url`.
  Object.entries({ id: 'onvif_live_player', device: 'camera', hostname: device.ip, port: '80', channel: '1', profile: 'live', username: '', password: '', https: 'false', width: '100%', height: '100%' })
    .forEach(([name, value]) => made.setAttribute(name, value));
  byId('onvif_live_video').replaceChildren(made);
  setupTilePlayer(made, {
    statechange: () => {},
    timestamp: () => {
      if (own !== run || timer === 0) return;
      window.clearTimeout(timer);
      timer = 0;
      tell(() => streamText(profile));
    },
    meta: () => {},
    statistics: () => {},
    error: (event) => console.warn('[onvifLive] player', event.detail),
  });
  made.transportFactory = createRtspTransportFactory(profile.url, account, fail);
  player = made;
  tell(() => t('onvifLive.starting'));
  timer = window.setTimeout(() => fail('noPicture', t('onvifLive.noPicture')), PICTURE_MS);
  renderStreams();
  made.play();
}

async function login(): Promise<void> {
  const host = http;
  const asked = device;
  if (host === null || asked === null) return;
  stop();
  const own = run;
  const button = byId<HTMLButtonElement>('onvif_live_login');
  const typed = { username: input('onvif_live_username').value.trim(), password: input('onvif_live_password').value };
  profiles = [];
  renderStreams();
  button.disabled = true;
  tell(() => t('check.running'));
  try {
    const answer = await host.onvifProfiles(asked.service, typed.username, typed.password);
    if (own !== run) return;
    if ('problem' in answer) {
      tellProblem(answer.problem, answer.detail);
      return;
    }
    account = typed;
    ({ profiles } = answer);
    byId('onvif_live_stream').replaceChildren(...profiles.map((profile, i) => new Option(streamText(profile), String(i))));
    play();
  } catch (error) {
    if (own !== run) return;
    const reason = String((error as Error)?.message ?? error);
    if (/^unknown command|older/.test(reason)) tell(() => t('network.oldHost'), true);
    else tellProblem('failed', reason);
  } finally {
    button.disabled = false;
  }
}

function setup(): DialogController {
  const made = setupDialog('onvif_live_modal', () => {
    stop();
    http?.close();
    http = null;
    device = null;
    profiles = [];
    account = { username: '', password: '' };
    input('onvif_live_username').value = input('onvif_live_password').value = '';
    renderStreams();
  });
  byId('onvif_live_form').addEventListener('submit', (event) => {
    event.preventDefault();
    void login();
  });
  byId('onvif_live_stream').addEventListener('change', play);
  byId('onvif_live_play').addEventListener('click', play);
  byId('onvif_live_stop').addEventListener('click', () => {
    stop();
    tell(() => '');
  });
  byId('onvif_live_sound').addEventListener('click', () => {
    if (player === null) return;
    hasSound = !hasSound;
    if (hasSound) player.unmute();
    else player.mute();
    renderStreams();
  });
  onLocaleChanged(() => { byId('onvif_live_message').textContent = message.text(); });
  return made;
}

export function openOnvifLive(chosen: OnvifDevice): void {
  dialog ??= setup();
  device = chosen;
  http = new NativeHttp();
  byId('onvif_live_title').textContent = `${chosen.name || chosen.model || 'ONVIF'} (${chosen.ip})`;
  tell(() => '');
  renderStreams();
  dialog.open(input('onvif_live_username'));
}
