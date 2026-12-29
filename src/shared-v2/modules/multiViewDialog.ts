// Multi-camera view -- SRS FR-2.18 (ROADMAP F5): four listed cameras at once,
// page by page, Live only; and FR-5.4 (ROADMAP F36): the same with the selected
// channels of the connected camera. Each tile has its own player and SUNAPI login;
// state.ts's shared ones stay with the page's own player.

import { createNativeTransportFactory } from '../../common/scripts/nativeWebSocketTransport';
import type { NativeSunapiClient } from '../../common/scripts/nativeSunapiClient';
import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import type { MessageKey } from '../../component/i18n/i18n';
import { stopCameraTour } from './cameraTourControl';
import { getConnectionPhase, noteSunapiInitFailed, subscribeConnectionPhase } from './connectionPanel';
import { setupDialog, type DialogController } from './dialog';
import { checkUserAccount, createEl } from './helpers';
import { channelCount, isLoginRefused, pickTileProfile, TILE_COUNT, TILE_TIMEOUT_MS, type StreamProfile } from './multiView';
import { setupTilePlayer } from './playerEvents';
import { state } from './state';
import { loginToDevice } from './sunapiLogin';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: any;

type Row = string[];
export interface ConnectionTarget { host: string; port: string; https: boolean }
interface TileSource {
  /** Tells the sources of one opening apart. */
  key: string;
  caption: string;
  target: ConnectionTarget;
  /** From 1. */
  channel: number;
  /** Read from the camera when not given. */
  profiles?: StreamProfile[];
}
interface Login { username: string; password: string; device: string }

let dialog: DialogController;
let tiles: Tile[] = [];
let sources: TileSource[] = [];
/** The channels of the connected camera, while they are shown; else empty. */
let channels: TileSource[] = [];
let login: Login = { username: '', password: '', device: 'camera' };
/** Index in `sources` of the first tile. */
let first = 0;
/** What refused the login since the dialog was opened: a source's key, or a
 *  camera's address when the camera itself did. */
let refused = new Set<string>();
/** The last login to each camera that was started since then. */
let logins = new Map<string, Promise<unknown>>();

class Tile {
  readonly element = createEl('div', { class: 'multi-view-tile' });
  private readonly video = createEl('div', { class: 'multi-view-video' });
  private readonly message = createEl('span', {});
  private readonly again = createEl('button', { type: 'button' });
  private native: NativeSunapiClient | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Raised by every start and stop: an answer to an older one is dropped. */
  private run = 0;
  /** Of the opening this tile belongs to: a late answer may come after it. */
  private readonly refused = refused;
  private readonly logins = logins;

  /** `slot`: 1 to 4, for the player's id. */
  constructor(readonly source: TileSource, readonly slot: number) {
    const caption = createEl('div', { class: 'multi-view-caption', text: source.caption });
    const status = createEl('div', { class: 'multi-view-status', role: 'status' });
    translateElement(this.again, 'multi.again');
    this.again.addEventListener('click', () => { void this.start(); });
    status.append(this.message, this.again);
    this.element.append(this.video, status, caption);
  }

  private show(phase: 'connecting' | 'playing' | 'refused' | 'failed', key?: MessageKey): void {
    this.element.dataset.phase = phase;
    if (key !== undefined) translateElement(this.message, key);
    this.again.hidden = phase !== 'failed';
  }

  private waitForVideo(run: number): void {
    this.show('connecting', 'multi.connecting');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (run === this.run) this.fail('multi.noVideo');
    }, TILE_TIMEOUT_MS);
  }

  private fail(key: MessageKey, isRefused = false): void {
    this.stop();
    if (isRefused) this.refused.add(this.source.key);
    this.show(isRefused ? 'refused' : 'failed', key);
  }

  /** The channels of a camera log in one after another, and none after a
   *  refusal: at the same time, a wrong password would count once for each. */
  private async inTurn<T>(host: string, run: number, login: () => Promise<T>): Promise<T | undefined> {
    const before = this.logins.get(host);
    const mine = (async () => {
      await before?.catch(() => {});
      if (run !== this.run) return undefined;
      if (this.refused.has(host)) throw Object.assign(new Error('refused before'), { errorCode: 401 });
      try {
        return await login();
      } catch (error) {
        // Before the next one wakes up, and also when another page is shown by now.
        if (isLoginRefused((error as { errorCode?: unknown } | null)?.errorCode)) this.refused.add(host);
        throw error;
      }
    })();
    this.logins.set(host, mine);
    return mine;
  }

  stop(): void {
    this.run += 1;
    clearTimeout(this.timer);
    this.video.replaceChildren(); // the player closes its stream when it is removed
    this.native?.close();
    this.native = null;
  }

  async start(): Promise<void> {
    this.stop();
    const run = this.run;
    const { host, port, https } = this.source.target;
    if (this.refused.has(this.source.key) || this.refused.has(host)) { // on an earlier visit to this page
      this.fail('multi.refused', true);
      return;
    }
    this.waitForVideo(run);
    const { username, password, device } = login;
    const viaHost = IS_EXTENSION && https; // as a row's Connect: also a self-signed certificate
    const nvr = device === 'nvr';
    const target = {
      ClientIPAddress: '127.0.0.1', hostname: nvr ? host : '', cameraIp: nvr ? '' : host, port, user: username, username, password,
      deviceType: device, serverType: 'grunt', proxy: false, debug: false, async: true, protocol: https ? 'https' : 'http',
    };
    try {
      const manager = new SunapiManager();
      const attributes: any = await this.inTurn(host, run, () => loginToDevice(manager, target, viaHost, {
        get: () => this.native,
        set: (client) => { this.native = client; },
      }));
      if (run !== this.run) return;
      // Not every user may read the profiles; the player's usual one is tried then.
      const profiles = this.source.profiles
        ?? (await manager.getVideoProfile().catch(() => []))?.find((entry: any) => Number(entry.Channel) === this.source.channel - 1)?.Profiles ?? [];
      if (run !== this.run) return;
      const profile = String(pickTileProfile(profiles)?.Name ?? 'H.264');

      const player: any = document.createElement('rtsp-over-websocket');
      const byNumber = !isNaN(parseInt(profile, 10)); // as changeprofile()
      Object.entries({
        id: `multi_view_player${this.slot}`, class: 'multi-view-player', device, hostname: host, port, channel: String(this.source.channel),
        username, password, https: String(https), width: '100%', height: '100%', [byNumber ? 'profile_number' : 'profile']: profile,
      }).forEach(([name, value]) => player.setAttribute(name, value));
      this.video.replaceChildren(player);
      let streaming = false;
      setupTilePlayer(player, {
        statechange: (event) => {
          if (run !== this.run) return;
          streaming = event.detail?.readyState === RTSPOverWebSocketPlayState.PLAYING;
          // The player connects again by itself.
          if (!streaming && this.element.dataset.phase === 'playing') this.waitForVideo(run);
        },
        // Comes with each picture. PLAYING alone is only the answer to RTSP PLAY,
        // which a device without video (an I/O box) gives too.
        timestamp: () => {
          if (run !== this.run || !streaming || this.element.dataset.phase === 'playing') return;
          clearTimeout(this.timer);
          this.show('playing');
        },
        error: (event) => {
          if (run === this.run && isLoginRefused(event.detail?.error)) this.fail('multi.refused', true);
        },
      });
      player.android = attributes?.IsAndroid === true;
      player.transportFactory = viaHost ? createNativeTransportFactory() : undefined;
      player.sunapiClient = manager.getSunapiClient();
      player.play();
    } catch (error) {
      if (run !== this.run) return;
      const isRefused = isLoginRefused((error as { errorCode?: unknown } | null)?.errorCode);
      console.error('multi view:', host, error);
      this.fail(isRefused ? 'multi.refused' : 'multi.failed', isRefused);
    }
  }
}

function renderCount(): void {
  const last = first + tiles.length;
  document.getElementById('multi_view_count')!.textContent = t(channels.length > 0 ? 'multi.channelCount' : 'multi.count', {
    count: tiles.length > 1 ? `${first + 1}–${last}` : last, listed: sources.length,
  });
  document.getElementById('multi_view_pages')!.hidden = sources.length <= TILE_COUNT;
  (document.getElementById('multi_view_previous') as HTMLButtonElement).disabled = first === 0;
  (document.getElementById('multi_view_next') as HTMLButtonElement).disabled = last >= sources.length;
}

/** Shows the page that starts at `index`. A tile that is on it already goes on. */
function showPage(index: number): void {
  first = index;
  const page = sources.slice(first, first + TILE_COUNT);
  tiles.filter((tile) => !page.includes(tile.source)).forEach((tile) => {
    tile.stop();
    tile.element.remove();
  });
  const kept = tiles.filter((tile) => page.includes(tile.source));
  const freeSlots = Array.from({ length: TILE_COUNT }, (_, i) => i + 1).filter((slot) => !kept.some((tile) => tile.slot === slot));
  const added: Tile[] = [];
  tiles = page.map((source) => {
    const tile = kept.find((one) => one.source === source);
    if (tile !== undefined) return tile;
    added.push(new Tile(source, freeSlots.shift()!));
    return added[added.length - 1];
  });
  document.getElementById('multi_view_grid')!.append(...added.map((tile) => tile.element));
  // Not by moving the elements: a player that leaves the document stops.
  tiles.forEach((tile, i) => { tile.element.style.order = String(i); });
  renderCount();
  added.forEach((tile) => { void tile.start(); });
}

function show(all: TileSource[], ofChannels: boolean): void {
  stopCameraTour();
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  login = { username: value('username'), password: value('password'), device: value('device_type') === 'nvr' ? 'nvr' : 'camera' };
  channels = ofChannels ? all : [];
  sources = ofChannels ? all.slice(0, TILE_COUNT) : all;
  refused = new Set();
  logins = new Map();
  renderChannelChoice();
  dialog.open(document.querySelector<HTMLElement>('#multi_view_modal .close-popup')!);
  showPage(0);
}

function openCameras(all: TileSource[]): void {
  try {
    checkUserAccount();
  } catch (error) {
    // The address comes from the list; only the login has to be there.
    if (/User (Name|Password)/.test((error as Error).message)) {
      noteSunapiInitFailed(error);
      return;
    }
  }
  show(all, false);
}

/** FR-5.4: one checkbox per channel, above the tiles. */
function renderChannelChoice(): void {
  const choice = document.getElementById('multi_view_channels')!;
  choice.hidden = channels.length === 0;
  choice.replaceChildren(...channels.map((source) => {
    const label = createEl('label', {});
    const box = createEl('input', { type: 'checkbox', value: String(source.channel) }) as HTMLInputElement;
    box.checked = sources.includes(source);
    box.addEventListener('change', () => {
      sources = channels.filter((one) => (one === source ? box.checked : sources.includes(one)));
      // The last page can be gone now.
      showPage(Math.min(first, Math.max(0, Math.ceil(sources.length / TILE_COUNT) - 1) * TILE_COUNT));
    });
    label.append(box, source.caption);
    return label;
  }));
}

/** The channels of the connected camera; none when it has only one. */
function connectedChannels(): TileSource[] {
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  // An NVR plays a channel without a choice of stream: ROADMAP F16.
  if (getConnectionPhase() !== 'connected' || value('device_type') !== 'camera') return [];
  const listed: any[] = state.deviceInformation.channels ?? [];
  const count = channelCount(state.deviceInformation.attributes, listed.length);
  if (count < 2) return [];
  const target = { host: value('hostname').trim(), port: value('port').trim(), https: (document.getElementById('https_radio') as HTMLInputElement).checked };
  return Array.from({ length: count }, (_, i) => ({
    key: String(i + 1), caption: t('multi.channel', { channel: i + 1 }), target, channel: i + 1,
    profiles: listed.find((entry) => Number(entry?.Channel) === i)?.Profile?.Profiles,
  }));
}

function closed(): void {
  tiles.forEach((tile) => tile.stop());
  tiles = [];
  sources = [];
  channels = [];
  login = { ...login, password: '' };
  document.getElementById('multi_view_grid')!.replaceChildren();
}

/** `listed`: the rows the discovery list shows now; `target`: where a row's
 *  Connect button would connect to. */
export function setupMultiView(listed: () => Row[], targetOf: (row: Row) => ConnectionTarget): void {
  dialog = setupDialog('multi_view_modal', closed);
  document.getElementById('discovery_multi')!.addEventListener('click', () => openCameras(listed().map((row) => {
    const target = targetOf(row);
    return { key: target.host, caption: row[0] ? `${row[0]} (${row[1]})` : row[1], target, channel: 1 };
  })));
  const channelsButton = document.getElementById('multi_channels') as HTMLButtonElement;
  channelsButton.addEventListener('click', () => show(connectedChannels(), true));
  subscribeConnectionPhase(() => { channelsButton.hidden = connectedChannels().length === 0; });
  document.getElementById('multi_view_previous')!.addEventListener('click', () => showPage(first - TILE_COUNT));
  document.getElementById('multi_view_next')!.addEventListener('click', () => showPage(first + TILE_COUNT));
  onLocaleChanged(renderCount);
}
