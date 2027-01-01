// Multi-camera view -- SRS FR-2.18 (ROADMAP F5): four or nine listed cameras at
// once, page by page, Live only. Each tile has its own player and SUNAPI login; state.ts's
// shared ones stay with the page's own player. The channels of ONE camera:
// channelGrid.ts.

import { createNativeTransportFactory } from '../../common/scripts/nativeWebSocketTransport';
import type { NativeSunapiClient } from '../../common/scripts/nativeSunapiClient';
import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import type { MessageKey } from '../../component/i18n/i18n';
import { setupMultiViewAnalysis, stopViewAnalysis } from './analysis/multiViewAnalysis';
import { stopCameraTour } from './cameraTourControl';
import { noteSunapiInitFailed } from './connectionPanel';
import { setupDialog, type DialogController } from './dialog';
import { checkUserAccount, createEl } from './helpers';
import { chosenCameras, isLoginRefused, LARGE_TILE_COUNT, LoginTurns, pageStart, pickFullProfile, pickTileProfile, rememberChoice, TILE_COUNT, TILE_TIMEOUT_MS } from './multiView';
import { setupTilePlayer } from './playerEvents';
import { setViewTiles } from './agent/agentCameras';
import { isRecordingView, noteTileMetadata, noteTileTime, recordTile, releaseTile, setupMultiViewRecording, stopRecordingView, wantsLargePicture } from './recording/multiViewRecording';
import { savedAccounts } from './savedAccounts';
import { rateText, StreamRate } from './streamRate';
import { loginToDevice } from './sunapiLogin';
import { attachSunapiClient } from './playerSunapiClient';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: any;

type Row = string[];
export interface ConnectionTarget { host: string; port: string; https: boolean }
interface TileSource {
  caption: string;
  target: ConnectionTarget;
  /** For its saved account (docs/saved-accounts/). */
  mac: string;
}
interface Login { username: string; password: string; device: string }

let dialog: DialogController;
let tiles: Tile[] = [];
/** The listed cameras, and the chosen ones of them, which are shown. */
let listedSources: TileSource[] = [];
let sources: TileSource[] = [];
let login: Login = { username: '', password: '', device: 'camera' };
/** Index in `sources` of the first tile. */
let first = 0;
/** Tiles per page. */
let perPage = TILE_COUNT;
const LAYOUT_KEY = 'wisenet-multi-view-tiles';
const CHOICE_KEY = 'wisenet-multi-view-cameras';
/** While it records, a camera without a stream is tried again after this long. */
const RETRY_MS = 30000;
/** As in control-panel.css: one column there, and nine would be too much to scroll. */
const narrow = window.matchMedia('(max-width: 600px)');
/** The logins since the dialog was opened, by camera address: a tile that comes
 *  back waits for the login that its page started before. */
let logins = new Map<string, LoginTurns>();

class Tile {
  readonly element = createEl('div', { class: 'multi-view-tile' });
  /** null without a stream. */
  player: any = null;
  private readonly video = createEl('div', { class: 'multi-view-video' });
  private readonly message = createEl('span', {});
  private readonly again = createEl('button', { type: 'button' });
  private native: NativeSunapiClient | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Raised by every start and stop: an answer to an older one is dropped. */
  private run = 0;
  private readonly logins: LoginTurns;
  /** The login in use is the saved one, not the connection card's. */
  private usesSaved = false;
  readonly rate = new StreamRate();
  private readonly rateLabel = createEl('span', { class: 'stream-rate' });

  /** `slot`: 1 to 9, for the player's id. */
  constructor(readonly source: TileSource, readonly slot: number) {
    const { host } = source.target;
    this.logins = logins.get(host) ?? new LoginTurns();
    logins.set(host, this.logins);
    const caption = createEl('div', { class: 'multi-view-caption' });
    caption.append(createEl('span', { class: 'multi-view-name', text: source.caption }), this.rateLabel);
    const status = createEl('div', { class: 'multi-view-status', role: 'status' });
    translateElement(this.again, 'multi.again');
    this.again.addEventListener('click', () => { void this.start(); });
    status.append(this.message, this.again);
    this.element.append(this.video, status, caption);
  }

  get name(): string {
    return this.source.caption;
  }

  get host(): string {
    return this.source.target.host;
  }

  get macAddress(): string {
    return this.source.mac;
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

  /** `refusal`: the error code, when the login was refused. */
  private fail(key: MessageKey, refusal?: unknown): void {
    const isRefused = refusal !== undefined;
    this.stop();
    if (isRefused) {
      this.logins.refused = true;
      if (this.usesSaved) void savedAccounts.loginFailed(this.source.mac, refusal);
    }
    this.show(isRefused ? 'refused' : 'failed', key);
    // Nobody may be there to press Try again. Never after a refused login.
    if (!isRefused && isRecordingView()) this.timer = setTimeout(() => { if (isRecordingView()) this.retry(); }, RETRY_MS);
  }

  retry(): void {
    if (this.element.dataset.phase === 'failed') void this.start();
  }

  stop(): void {
    this.run += 1;
    clearTimeout(this.timer);
    releaseTile(this);
    this.player = null;
    this.video.replaceChildren(); // the player closes its stream when it is removed
    this.rate.reset();
    this.rateLabel.textContent = '';
    renderTotalRate();
    this.native?.close();
    this.native = null;
  }

  async start(): Promise<void> {
    this.stop();
    const run = this.run;
    const { host, port, https } = this.source.target;
    if (this.logins.refused) { // on an earlier visit to this page
      this.fail('multi.refused', 401);
      return;
    }
    this.waitForVideo(run);
    const typed = login;
    const saved = await savedAccounts.get(this.source.mac);
    if (run !== this.run) return;
    this.usesSaved = saved !== null;
    const { username, password } = saved ?? typed;
    const { device } = typed;
    if (username === '' || password === '') {
      this.fail('account.none');
      return;
    }
    const viaHost = IS_EXTENSION && https; // as a row's Connect: also a self-signed certificate
    const nvr = device === 'nvr';
    const target = {
      ClientIPAddress: '127.0.0.1', hostname: nvr ? host : '', cameraIp: nvr ? '' : host, port, user: username, username, password,
      deviceType: device, serverType: 'grunt', proxy: false, debug: false, async: true, protocol: https ? 'https' : 'http',
    };
    try {
      const manager = new SunapiManager();
      const attributes: any = await this.logins.run(() => run === this.run, () => loginToDevice(manager, target, viaHost, {
        get: () => this.native,
        set: (client) => { this.native = client; },
      }));
      if (run !== this.run) return;
      // Not every user may read the profiles; the player's usual one is tried then.
      const profiles = (await manager.getVideoProfile().catch(() => []))?.find((entry: any) => Number(entry.Channel) === 0)?.Profiles ?? [];
      if (run !== this.run) return;
      const profile = String((wantsLargePicture() ? pickFullProfile(profiles, '') : pickTileProfile(profiles))?.Name ?? 'H.264');

      const player: any = document.createElement('rtsp-over-websocket');
      const byNumber = !isNaN(parseInt(profile, 10)); // as changeprofile()
      Object.entries({
        id: `multi_view_player${this.slot}`, class: 'multi-view-player', device, hostname: host, port, channel: '1',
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
        timestamp: (event) => {
          noteTileTime(this, event.detail?.timestamp);
          if (run !== this.run || !streaming || this.element.dataset.phase === 'playing') return;
          clearTimeout(this.timer);
          this.show('playing');
        },
        meta: (event) => noteTileMetadata(this, event.detail?.xml),
        statistics: (event) => {
          if (run !== this.run || !this.rate.add(event.detail?.statistics)) return;
          this.rateLabel.textContent = rateText(this.rate.value);
          renderTotalRate();
        },
        error: (event) => {
          if (run === this.run && isLoginRefused(event.detail?.error)) this.fail('multi.refused', event.detail.error);
        },
      });
      player.android = attributes?.IsAndroid === true;
      player.transportFactory = viaHost ? createNativeTransportFactory() : undefined;
      attachSunapiClient(player, manager.getSunapiClient());
      this.player = player;
      recordTile(this);
      player.play();
    } catch (error) {
      if (run !== this.run) return;
      const errorCode = (error as { errorCode?: unknown } | null)?.errorCode;
      console.error('multi view:', host, error);
      if (isLoginRefused(errorCode)) this.fail('multi.refused', errorCode);
      else this.fail('multi.failed');
    }
  }
}

/** FR-2.22: all tiles together. */
function renderTotalRate(): void {
  const rates = tiles.map((tile) => tile.rate.value).filter((rate) => rate !== null);
  document.getElementById('multi_view_rate')!.textContent = rates.length < 2 ? '' : t('multi.totalRate', { rate: rateText(rates.reduce((sum, rate) => sum + rate, 0)) });
}

function renderCount(): void {
  const last = first + tiles.length;
  document.getElementById('multi_view_count')!.textContent = t(sources.length < listedSources.length ? 'multi.countChosen' : 'multi.count', {
    count: tiles.length > 1 ? `${first + 1}–${last}` : last, listed: sources.length,
  });
  document.getElementById('multi_view_pages')!.hidden = sources.length <= perPage;
  (document.getElementById('multi_view_previous') as HTMLButtonElement).disabled = first === 0;
  (document.getElementById('multi_view_next') as HTMLButtonElement).disabled = last >= sources.length;
}

/** Shows the page that starts at `index`. A tile that is on it already goes on. */
function showPage(index: number): void {
  first = index;
  const page = sources.slice(first, first + perPage);
  tiles.filter((tile) => !page.includes(tile.source)).forEach((tile) => {
    tile.stop();
    tile.element.remove();
  });
  const kept = tiles.filter((tile) => page.includes(tile.source));
  // All nine, also in 2x2: a tile that stays keeps the slot that it got in 3x3.
  const freeSlots = Array.from({ length: LARGE_TILE_COUNT }, (_, i) => i + 1).filter((slot) => !kept.some((tile) => tile.slot === slot));
  const added: Tile[] = [];
  tiles = page.map((source) => {
    const tile = kept.find((one) => one.source === source);
    if (tile !== undefined) return tile;
    added.push(new Tile(source, freeSlots.shift()!));
    return added[added.length - 1];
  });
  const grid = document.getElementById('multi_view_grid')!;
  grid.dataset.tiles = String(perPage);
  grid.append(...added.map((tile) => tile.element));
  // Not by moving the elements: a player that leaves the document stops.
  tiles.forEach((tile, i) => { tile.element.style.order = String(i); });
  renderCount();
  renderTotalRate();
  added.forEach((tile) => { void tile.start(); });
}

/** By MAC address, so that a camera with a new IP address stays chosen. */
const choiceKey = ({ mac, target }: TileSource): string => mac.toLowerCase() || target.host;

function storedChoice(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((key) => typeof key === 'string') : []);
  } catch { // storage blocked, or not ours
    return new Set();
  }
}

/** The choice since the page was opened, also when storage is blocked. */
let choice: Set<string> | null = null;
const currentChoice = (): Set<string> => (choice ??= storedChoice());

const choices = (): HTMLInputElement[] => Array.from(document.querySelectorAll<HTMLInputElement>('#multi_view_choices input'));

function renderChooser(): void {
  const ticked = choices().filter((input) => input.checked).length;
  const all = document.getElementById('multi_view_choose_all') as HTMLInputElement;
  all.checked = ticked > 0 && ticked === listedSources.length;
  all.indeterminate = ticked > 0 && !all.checked;
  (document.getElementById('multi_view_show') as HTMLButtonElement).disabled = ticked === 0;
}

function openChooser(open: boolean): void {
  document.getElementById('multi_view_chooser')!.hidden = !open;
  document.getElementById('multi_view_choose')!.setAttribute('aria-expanded', String(open));
  document.getElementById('multi_view_choices')!.replaceChildren(...(open ? listedSources : []).map((source) => {
    const input = createEl('input', { type: 'checkbox' });
    input.checked = sources.includes(source);
    const label = createEl('label', {});
    label.append(input, ` ${source.caption}`);
    return label;
  }));
  renderChooser();
}

/** All at once and not with each tick, which would close and open streams. */
function showChosen(): void {
  const ticked = listedSources.filter((_, i) => choices()[i]?.checked);
  if (ticked.length === 0) return;
  choice = new Set(rememberChoice(listedSources.map(choiceKey), ticked.map(choiceKey), currentChoice()));
  try { localStorage.setItem(CHOICE_KEY, JSON.stringify([...choice])); } catch { /* storage blocked */ }
  sources = ticked;
  openChooser(false);
  document.getElementById('multi_view_choose')!.focus();
  showPage(0);
}

const layoutSelect = (): HTMLSelectElement => document.getElementById('multi_view_layout') as HTMLSelectElement;

/** The cameras that are on the new page too go on without another login. */
function applyLayout(): void {
  if (isRecordingView()) return; // after it
  const wanted = narrow.matches ? TILE_COUNT : Number(layoutSelect().value);
  if (wanted === perPage) return;
  perPage = wanted;
  if (sources.length > 0) showPage(pageStart(first, perPage));
}

function show(all: TileSource[]): void {
  stopCameraTour();
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  login = { username: value('username'), password: value('password'), device: value('device_type') === 'nvr' ? 'nvr' : 'camera' };
  listedSources = all;
  sources = chosenCameras(all, currentChoice(), choiceKey);
  openChooser(false);
  logins = new Map();
  dialog.open(document.querySelector<HTMLElement>('#multi_view_modal .close-popup')!);
  showPage(0);
}

function openCameras(all: TileSource[]): void {
  try {
    if (!all.some((source) => savedAccounts.has(source.mac))) checkUserAccount();
  } catch (error) {
    // The address comes from the list; only the login has to be there.
    if (/User (Name|Password)/.test((error as Error).message)) {
      noteSunapiInitFailed(error);
      return;
    }
  }
  show(all);
}

/** Another page, choice or layout would end the streams that are recorded. */
function lock(locked: boolean): void {
  if (locked) openChooser(false);
  document.getElementById('multi_view_changes')!.toggleAttribute('disabled', locked);
  if (!locked) applyLayout();
}

function closed(): void {
  void stopRecordingView(true);
  stopViewAnalysis();
  tiles.forEach((tile) => tile.stop());
  tiles = [];
  renderTotalRate();
  sources = [];
  listedSources = [];
  openChooser(false);
  lock(false);
  login = { ...login, password: '' };
  document.getElementById('multi_view_grid')!.replaceChildren();
}

/** `listed`: the rows the discovery list shows now; `target`: where a row's
 *  Connect button would connect to. */
export function setupMultiView(listed: () => Row[], targetOf: (row: Row) => ConnectionTarget): void {
  dialog = setupDialog('multi_view_modal', closed);
  document.getElementById('discovery_multi')!.addEventListener('click', () => openCameras(listed().map((row) => {
    const target = targetOf(row);
    return { caption: row[0] ? `${row[0]} (${row[1]})` : row[1], target, mac: row[2] };
  })));
  document.getElementById('multi_view_previous')!.addEventListener('click', () => showPage(first - perPage));
  document.getElementById('multi_view_next')!.addEventListener('click', () => showPage(first + perPage));
  document.getElementById('multi_view_choose')!.addEventListener('click', () => openChooser(document.getElementById('multi_view_chooser')!.hidden));
  document.getElementById('multi_view_choices')!.addEventListener('change', renderChooser);
  document.getElementById('multi_view_choose_all')!.addEventListener('change', function (this: HTMLInputElement) {
    choices().forEach((input) => { input.checked = this.checked; });
    renderChooser();
  });
  document.getElementById('multi_view_chooser')!.addEventListener('submit', (event) => {
    event.preventDefault();
    showChosen();
  });
  setupMultiViewAnalysis(() => tiles);
  setViewTiles(() => tiles);
  setupMultiViewRecording({ tiles: () => tiles, restart: () => tiles.forEach((tile) => { void tile.start(); }), lock });
  const layout = layoutSelect();
  let stored: string | null = null;
  try { stored = localStorage.getItem(LAYOUT_KEY); } catch { /* storage blocked */ }
  if (Array.from(layout.options).some((option) => option.value === stored)) layout.value = stored!;
  applyLayout();
  layout.addEventListener('change', () => {
    try { localStorage.setItem(LAYOUT_KEY, layout.value); } catch { /* storage blocked */ }
    applyLayout();
  });
  narrow.addEventListener('change', applyLayout);
  onLocaleChanged(renderCount);
}
