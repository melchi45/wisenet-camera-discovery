// Multi-camera view -- SRS FR-2.18 (ROADMAP F5): four listed cameras
// at once, page by page, Live only. Each tile has its own player and SUNAPI login;
// state.ts's shared ones stay with the page's own player.

import { createNativeTransportFactory } from '../../common/scripts/nativeWebSocketTransport';
import { NativeSunapiClient } from '../../common/scripts/nativeSunapiClient';
import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import type { MessageKey } from '../../component/i18n/i18n';
import { stopCameraTour } from './cameraTourControl';
import { noteSunapiInitFailed } from './connectionPanel';
import { setupDialog, type DialogController } from './dialog';
import { checkUserAccount, createEl } from './helpers';
import { isLoginRefused, pickTileProfile, TILE_COUNT, TILE_TIMEOUT_MS } from './multiView';
import { setupTilePlayer } from './playerEvents';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: any;

type Row = string[];
export interface ConnectionTarget { host: string; port: string; https: boolean }
interface Login { username: string; password: string; device: string }

let dialog: DialogController;
let targetOf: (row: Row) => ConnectionTarget;
let tiles: Tile[] = [];
let rows: Row[] = [];
let login: Login = { username: '', password: '', device: 'camera' };
/** Index in `rows` of the first tile. */
let first = 0;
/** Cameras that refused the login since the dialog was opened. */
let refusedHosts = new Set<string>();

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
  private readonly refusedHosts = refusedHosts;

  constructor(private readonly row: Row, private readonly index: number) {
    const caption = createEl('div', { class: 'multi-view-caption', text: row[0] ? `${row[0]} (${row[1]})` : row[1] });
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

  private fail(key: MessageKey, refused = false): void {
    this.stop();
    if (refused) this.refusedHosts.add(targetOf(this.row).host);
    this.show(refused ? 'refused' : 'failed', key);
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
    const { host, port, https } = targetOf(this.row);
    if (this.refusedHosts.has(host)) { // on an earlier visit to this page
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
      let attributes: any;
      if (viaHost) {
        this.native = new NativeSunapiClient(target);
        manager.attach(this.native);
        attributes = await this.native.initDevice(target);
      } else {
        attributes = await manager.init(target);
      }
      if (run !== this.run) return;
      // Not every user may read the profiles; the player's usual one is tried then.
      const channels: any[] = await manager.getVideoProfile().catch(() => []);
      if (run !== this.run) return;
      const profiles = channels?.find((channel) => Number(channel.Channel) === 0)?.Profiles ?? [];
      const profile = String(pickTileProfile(profiles)?.Name ?? 'H.264');

      const player: any = document.createElement('rtsp-over-websocket');
      const byNumber = !isNaN(parseInt(profile, 10)); // as changeprofile()
      Object.entries({
        id: `multi_view_player${this.index + 1}`, class: 'multi-view-player', device, hostname: host, port, channel: '1',
        username, password, https: String(https), width: '100%', height: '100%', [byNumber ? 'profile_number' : 'profile']: profile,
      }).forEach(([name, value]) => player.setAttribute(name, value));
      this.video.replaceChildren(player);
      setupTilePlayer(player, {
        statechange: (event) => {
          if (run !== this.run) return;
          if (event.detail?.readyState === RTSPOverWebSocketPlayState.PLAYING) {
            clearTimeout(this.timer);
            this.show('playing');
          } else if (this.element.dataset.phase === 'playing') {
            this.waitForVideo(run); // the player connects again by itself
          }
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
      const refused = isLoginRefused((error as { errorCode?: unknown } | null)?.errorCode);
      if (refused) this.refusedHosts.add(host); // also when another page is shown by now
      if (run !== this.run) return;
      console.error('multi view:', host, error);
      this.fail(refused ? 'multi.refused' : 'multi.failed', refused);
    }
  }
}

function renderCount(): void {
  const last = first + tiles.length;
  document.getElementById('multi_view_count')!.textContent = t('multi.count', {
    count: tiles.length > 1 ? `${first + 1}–${last}` : last, listed: rows.length,
  });
  document.getElementById('multi_view_pages')!.hidden = rows.length <= TILE_COUNT;
  (document.getElementById('multi_view_previous') as HTMLButtonElement).disabled = first === 0;
  (document.getElementById('multi_view_next') as HTMLButtonElement).disabled = last >= rows.length;
}

/** Closes the tiles shown now and opens the page that starts at `index`. */
function showPage(index: number): void {
  tiles.forEach((tile) => tile.stop());
  first = index;
  tiles = rows.slice(first, first + TILE_COUNT).map((row, i) => new Tile(row, i));
  renderCount();
  document.getElementById('multi_view_grid')!.replaceChildren(...tiles.map((tile) => tile.element));
  tiles.forEach((tile) => { void tile.start(); });
}

function open(listed: Row[]): void {
  try {
    checkUserAccount();
  } catch (error) {
    // The address comes from the list; only the login has to be there.
    if (/User (Name|Password)/.test((error as Error).message)) {
      noteSunapiInitFailed(error);
      return;
    }
  }
  stopCameraTour();
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  login = { username: value('username'), password: value('password'), device: value('device_type') === 'nvr' ? 'nvr' : 'camera' };
  rows = listed;
  refusedHosts = new Set();
  dialog.open(document.querySelector<HTMLElement>('#multi_view_modal .close-popup')!);
  showPage(0);
}

function closed(): void {
  tiles.forEach((tile) => tile.stop());
  tiles = [];
  login = { ...login, password: '' };
  document.getElementById('multi_view_grid')!.replaceChildren();
}

/** `listed`: the rows the discovery list shows now; `target`: where a row's
 *  Connect button would connect to. */
export function setupMultiView(listed: () => Row[], target: (row: Row) => ConnectionTarget): void {
  targetOf = target;
  dialog = setupDialog('multi_view_modal', closed);
  document.getElementById('discovery_multi')!.addEventListener('click', () => open(listed()));
  document.getElementById('multi_view_previous')!.addEventListener('click', () => showPage(first - TILE_COUNT));
  document.getElementById('multi_view_next')!.addEventListener('click', () => showPage(first + TILE_COUNT));
  onLocaleChanged(renderCount);
}
