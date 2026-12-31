// Channel grid -- SRS FR-5.5 (ROADMAP F38): the channels of the connected
// camera at once in #video-panel, one to nine on a page, Live only.
//
// Each channel has its own <rtsp-over-websocket>. Selecting one makes it the
// page's selected player (state.selectedPlayerId), so every control works on it
// without knowing about the grid. The page's own player stays in the document,
// stopped and hidden, and takes over again when the grid closes.
//
// Never move a player in the document: it stops when it is taken out. Order and
// size are CSS only.

import { createNativeTransportFactory } from '../../common/scripts/nativeWebSocketTransport';
import type { NativeSunapiClient } from '../../common/scripts/nativeSunapiClient';
import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import type { MessageKey } from '../../component/i18n/i18n';
import { mountSwitch, type SwitchController } from '../../component/switch/switch';
import { hasSound, syncAudioControls } from './audio';
import { isTourRunning } from './cameraTourControl';
import { getConnectionPhase, subscribeConnectionPhase, syncStreamIndicator } from './connectionPanel';
import { applyChannelCapabilities } from './device';
import { setChannelGridLayout } from './dynamicLayout';
import { createEl } from './helpers';
import {
  channelCount, DEFAULT_LAYOUT, GRID_LAYOUTS, gridLayouts, gridShape, isLoginRefused, LARGE_TILE_COUNT, LoginTurns, pageStart, pickFullProfile, pickTileProfile, TILE_TIMEOUT_MS,
  type GridLayout, type StreamProfile,
} from './multiView';
import { registerPlayer } from './playerEvents';
import { subscribePlayerEvent } from './playerEventHub';
import { state } from './state';
import { rateText, StreamRate } from './streamRate';
import { trackStreamLoader } from './streamLoader';
import { loginToDevice } from './sunapiLogin';
import { play, syncVideoControls } from './videoControl';
import { renderVideoProfileInfo } from './videoProfile';
import { attachSunapiClient } from './playerSunapiClient';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: any;

const OPEN_KEY = 'wisenet-channel-grid';
const LAYOUT_KEY = 'wisenet-channel-grid-layout';
/** As the multi-camera view. */
const narrow = window.matchMedia('(max-width: 600px)');
/** How long a stream may take to stop before it starts with another profile. */
const STOP_TIMEOUT_MS = 5000;
/** Chosen by the user on the page's own player: a new player starts with them. */
const COPIED_SETTINGS = ['framedrop', 'iframe', 'type', 'audioEncoderMode', 'bestshot', 'android'];

type Command = 'play' | 'stop' | 'pause' | 'resume';
type Phase = 'connecting' | 'playing' | 'stopped' | 'refused' | 'failed';
interface Channel { number: number; small: string; full: string }

/** The page's own player. */
let mainPlayerId = '';
let channels: Channel[] = [];
let tiles: Tile[] = [];
/** null: the grid is closed. */
let selected: Tile | null = null;
let enlarged: Tile | null = null;
/** Index in `channels` of the first tile. */
let first = 0;
/** The layout that the user chose, and the one in use: this camera or window may not offer it. */
let wantedLayout = DEFAULT_LAYOUT;
let layout: GridLayout = GRID_LAYOUTS.find(({ id }) => id === DEFAULT_LAYOUT)!;
/** The channel in the large place, where the layout has one: always the selected one. */
let largeChannel = 0;
let turns = new LoginTurns();
/** The player that gets the sound with its next picture. */
let soundFor: any = null;
let scopeSwitch: SwitchController;
let layoutSwitch: SwitchController;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const mainPlayer = (): any => document.getElementById(mainPlayerId);

function setProfile(player: any, profile: string): void {
  // As changeprofile(). The player clears the other one itself.
  if (isNaN(parseInt(profile, 10))) player.profile = profile;
  else player.profile_number = profile;
}

const profileOf = (player: any): string => String(player.profile_number ?? player.profile ?? '');

class Tile {
  readonly element = createEl('div', { class: 'channel-tile' });
  readonly player: any = document.createElement('rtsp-over-websocket');
  phase: Phase = 'stopped';
  private readonly message = createEl('span', {});
  private readonly again = createEl('button', { type: 'button' });
  private readonly rate = new StreamRate();
  private readonly rateLabel = createEl('span', { class: 'stream-rate' });
  private readonly turns = turns;
  private native: NativeSunapiClient | null = null;
  private loggedIn = false;
  private hasCapabilities = false;
  private disposed = false;
  private videoTimer: ReturnType<typeof setTimeout> | undefined;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set while the stream stops to start again with another profile. */
  private restarting = false;
  /** play() was called: the stream may still be on its way. */
  private requested = false;
  /** Raised by every start and stop: an answer to an older one is dropped. */
  private run = 0;

  /** `slot`: 2 to 10, for the player's id; 1 is the page's own player. */
  constructor(readonly channel: Channel, readonly slot: number) {
    const main = mainPlayer();
    const { player } = this;
    Object.entries({
      id: `rtsp-over-websocket${slot}`, class: 'channel-tile-player', device: 'camera', hostname: main.hostname, port: main.port,
      channel: String(channel.number), username: main.username, password: main.password, https: String(main.https === true),
      width: '100%', height: '100%',
    }).forEach(([name, value]) => player.setAttribute(name, value));
    setProfile(player, profileFor(channel));
    registerPlayer(player);
    COPIED_SETTINGS.forEach((name) => {
      if (main[name] !== undefined && main[name] !== null) player[name] = main[name];
    });
    player.GMT = Number(main.GMT) || 0; // text when it was set by an attribute
    player.transportFactory = main.transportFactory === undefined ? undefined : createNativeTransportFactory();
    trackStreamLoader(player);

    const caption = createEl('div', { class: 'multi-view-caption' });
    caption.append(createEl('span', { class: 'multi-view-name', text: t('multi.channel', { channel: channel.number }) }), this.rateLabel);
    const status = createEl('div', { class: 'channel-tile-status', role: 'status' });
    translateElement(this.again, 'multi.again');
    this.again.addEventListener('click', () => this.play());
    status.append(this.message, this.again);
    this.element.append(player, status, caption);
    this.element.addEventListener('click', () => select(this), true);
    this.element.addEventListener('contextmenu', () => select(this), true); // the player's menu is for this channel
    // Not the player's own double-click, which enters fullscreen.
    this.element.addEventListener('dblclick', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.again.contains(event.target as Node)) return;
      setEnlarged(enlarged === this ? null : this);
    }, true);
  }

  get active(): boolean {
    return this.phase === 'connecting' || this.phase === 'playing' || this.restarting;
  }

  /** Once: some of it asks the camera. */
  applyCapabilities(): void {
    if (this.hasCapabilities) return;
    this.hasCapabilities = true;
    applyChannelCapabilities(this.player, state.deviceInformation.attributes);
  }

  private show(phase: Phase, key?: MessageKey): void {
    if (this.disposed) return;
    this.phase = phase;
    if (!this.active) this.clearRate();
    this.element.dataset.phase = phase;
    if (key !== undefined) translateElement(this.message, key);
    this.again.hidden = phase !== 'failed';
    renderTransport();
  }

  private waitForVideo(): void {
    this.show('connecting', 'multi.connecting');
    clearTimeout(this.videoTimer);
    this.videoTimer = setTimeout(() => this.show('failed', 'multi.noVideo'), TILE_TIMEOUT_MS);
  }

  play(): void {
    if (this.active) return;
    if (this.turns.refused || this.phase === 'refused') {
      this.show('refused', 'multi.refused');
    } else if (this.player.readyState !== RTSPOverWebSocketPlayState.STOPPED) {
      this.restart(); // Try again on a stream without a picture
    } else {
      void this.start();
    }
  }

  private async start(): Promise<void> {
    const run = ++this.run;
    this.waitForVideo();
    try {
      if (!this.loggedIn) {
        const manager = new SunapiManager();
        const viaHost = IS_EXTENSION && byId<HTMLInputElement>('use_native_tls_proxy_checkbox').checked; // as Connect
        const attributes = await this.turns.run(() => run === this.run, () => loginToDevice(manager, { ...state.device } as any, viaHost, {
          get: () => this.native,
          set: (client) => { this.native = client; },
        }));
        if (run !== this.run || attributes === undefined) return;
        attachSunapiClient(this.player, manager.getSunapiClient());
        this.loggedIn = true;
      }
      this.requested = true;
      this.player.play();
    } catch (error) {
      if (run !== this.run) return;
      const refused = isLoginRefused((error as { errorCode?: unknown } | null)?.errorCode);
      console.error('channel grid:', this.channel.number, error);
      this.fail(refused ? 'multi.refused' : 'multi.failed', refused);
    }
  }

  private fail(key: MessageKey, refused: boolean): void {
    this.stop();
    this.show(refused ? 'refused' : 'failed', key);
  }

  stop(): void {
    this.run += 1;
    clearTimeout(this.videoTimer);
    clearTimeout(this.stopTimer);
    this.restarting = false;
    this.stopPlayer();
    if (this.active) this.show('stopped', 'grid.stopped');
  }

  /** FR-2.22. A stream that ended says nothing more. */
  onStatistics(statistics: unknown): void {
    if (this.active && this.rate.add(statistics)) this.rateLabel.textContent = rateText(this.rate.value);
  }

  private clearRate(): void {
    this.rate.reset();
    this.rateLabel.textContent = '';
  }

  private stopPlayer(): void {
    this.clearRate();
    if (!this.requested) return;
    this.requested = false;
    try {
      this.player.stop();
    } catch (error) {
      console.error('channel grid: stop', this.channel.number, error);
    }
  }

  pause(): void {
    if (this.player.readyState === RTSPOverWebSocketPlayState.PLAYING) this.player.pause();
  }

  resume(): void {
    if (this.player.readyState === RTSPOverWebSocketPlayState.PAUSED) this.player.resume();
  }

  /** The profile is part of the RTSP address: a stream that plays starts again. */
  useProfile(profile: string): void {
    if (profileOf(this.player) === profile) return;
    const wasActive = this.active;
    setProfile(this.player, profile);
    if (wasActive && this.requested) this.restart(); // else it has not started yet
  }

  private restart(): void {
    if (this.restarting) return;
    this.run += 1;
    this.restarting = true;
    if (hasSound(this.player)) soundFor = this.player; // a new stream is muted
    this.waitForVideo();
    this.stopTimer = setTimeout(() => this.stopped(), STOP_TIMEOUT_MS);
    this.stopPlayer();
  }

  private stopped(): void {
    if (!this.restarting) return;
    clearTimeout(this.stopTimer);
    this.restarting = false;
    this.player.player = null; // built for the old address: see connectionChange.ts
    void this.start();
  }

  onStateChange(readyState: unknown): void {
    if (readyState === RTSPOverWebSocketPlayState.STOPPED) {
      if (this.restarting) this.stopped();
      // The player connects again by itself after a lost stream, and says PLAYING then.
      else if (this.phase === 'playing') this.show('stopped', 'grid.stopped');
    } else if (readyState === RTSPOverWebSocketPlayState.PLAYING && this.phase === 'stopped') {
      this.waitForVideo();
    }
    renderTransport();
  }

  /** Comes with each picture; PLAYING alone is only the answer to RTSP PLAY. */
  onPicture(): void {
    if (this.restarting || (this.phase !== 'connecting' && this.phase !== 'failed')) return;
    clearTimeout(this.videoTimer);
    this.show('playing');
  }

  /** The user may not see this channel; the others go on. */
  onError(errorCode: unknown): void {
    if (isLoginRefused(errorCode)) this.fail('multi.refused', true);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.element.remove();
    this.native?.close();
    this.native = null;
  }
}

/** The channels of the connected camera; none when it has only one. */
function connectedChannels(): Channel[] {
  // An NVR plays a channel without a choice of stream: ROADMAP F16.
  if (getConnectionPhase() !== 'connected' || byId<HTMLSelectElement>('device_type').value !== 'camera') return [];
  const listed: any[] = state.deviceInformation.channels ?? [];
  const count = channelCount(state.deviceInformation.attributes, listed.length);
  if (count < 2) return [];
  const preferred = profileOf(mainPlayer());
  return Array.from({ length: count }, (_, index) => {
    const profiles: StreamProfile[] = listed.find((entry) => Number(entry?.Channel) === index)?.Profile?.Profiles ?? [];
    return {
      number: index + 1,
      small: String(pickTileProfile(profiles)?.Name ?? 'H.264'),
      full: String(pickFullProfile(profiles, preferred)?.Name ?? 'H.264'),
    };
  });
}

// ---------------------------------------------------------------------
// The selected channel.
// ---------------------------------------------------------------------

/** Makes `id` the page's selected player and shows its state in the controls. */
function showPlayer(id: string): void {
  state.selectedPlayerId = id;
  const player = state.getSelectedPlayer();
  byId<HTMLSelectElement>('player_list').value = id;
  byId<HTMLSelectElement>('channel').value = String(player.channel);
  renderVideoProfileInfo(); // the profiles of this channel
  byId<HTMLSelectElement>('profile').value = profileOf(player);
  renderVideoProfileInfo(); // and which one is chosen
  ['statistics', 'framedrop', 'iframe', 'minimap', 'bestshot'].forEach((name) => {
    byId<HTMLInputElement>(name).checked = player[name] === true;
  });
  byId<HTMLSelectElement>('renderer_type').value = player.type ?? 'auto';
  byId<HTMLSelectElement>('audio_encoder_mode').value = player.audioEncoderMode;
  byId<HTMLInputElement>('talk').checked = false;
  syncVideoControls();
  syncAudioControls();
  syncStreamIndicator();
}

/** Only the selected channel has sound and Talk. True when it had sound. */
function silence(player: any): boolean {
  const sound = hasSound(player);
  try {
    player.stopEarlyFireDetection(); // its check runs for one channel
    if (player.isplay === true && byId<HTMLInputElement>('talk').checked) player.talk(false);
    if (sound) player.mute();
  } catch (error) {
    console.error(error);
  }
  return sound;
}

function giveSound(player: any): void {
  soundFor = null;
  if (player.isplay === true) unmute(player);
  else soundFor = player;
}

function unmute(player: any): void {
  try {
    player.unmute();
  } catch { /* a stream without audio */ }
}

/** Alone on its page or in the large place, a channel shows its large picture, as when it is enlarged. */
const profileFor = (channel: Channel): string => (layout.tiles === 1 || (layout.large !== undefined && channel.number === largeChannel) ? channel.full : channel.small);

/** The large place went to another channel. */
function syncLargeProfile(): void {
  if (layout.large !== undefined) tiles.forEach((tile) => tile.useProfile(tile === enlarged ? tile.channel.full : profileFor(tile.channel)));
}

function select(tile: Tile): void {
  if (tile === selected || !tiles.includes(tile)) return;
  const sound = selected !== null && silence(selected.player);
  selected = tile;
  largeChannel = tile.channel.number;
  if (sound) giveSound(tile.player); // before its stream may start again, which keeps the sound
  syncLargeProfile();
  showPlayer(tile.player.id);
  tile.applyCapabilities();
  if (enlarged !== null) setEnlarged(tile);
  render();
}

/** `tile` fills the panel with its large picture; null: all of them again. */
function setEnlarged(tile: Tile | null): void {
  if (tile === enlarged || layout.tiles === 1) return;
  const before = enlarged;
  enlarged = tile;
  before?.useProfile(profileFor(before.channel));
  if (tile !== null) {
    select(tile);
    tile.useProfile(tile.channel.full);
  }
  syncLargeProfile();
  if (selected !== null) {
    byId<HTMLSelectElement>('profile').value = profileOf(selected.player);
    renderVideoProfileInfo();
  }
  render();
}

// ---------------------------------------------------------------------
// The grid.
// ---------------------------------------------------------------------

function render(): void {
  const grid = byId('channel_grid');
  const { columns, rows } = gridShape(layout, tiles.length);
  const shape = enlarged !== null ? 1 : columns / rows;
  grid.style.setProperty('--grid-columns', String(columns));
  grid.style.setProperty('--grid-rows', String(rows));
  grid.style.setProperty('--grid-large', String(layout.large ?? 1));
  grid.classList.toggle('has-large', layout.large !== undefined && tiles.length > 1);
  grid.classList.toggle('is-enlarged', enlarged !== null);
  // As .video's: split-layout.css fits the grid into the panel with it.
  grid.style.setProperty('--video-aspect', String((shape * 16) / 9));
  tiles.forEach((tile) => {
    tile.element.classList.toggle('is-selected', tile === selected);
    tile.element.classList.toggle('is-enlarged', tile === enlarged);
    tile.element.classList.toggle('is-large', tile === selected && layout.large !== undefined);
  });
  const from = first + 1;
  const last = first + tiles.length;
  byId('channel_grid_count').textContent = t('grid.count', { channels: from === last ? from : `${from}–${last}`, total: channels.length });
  byId('channel_grid_pages').hidden = channels.length <= layout.tiles;
  byId('channel_grid_enlarge').hidden = layout.tiles === 1;
  byId<HTMLButtonElement>('channel_grid_previous').disabled = first === 0;
  byId<HTMLButtonElement>('channel_grid_next').disabled = last >= channels.length;
  translateElement(byId('channel_grid_enlarge'), enlarged === null ? 'grid.enlarge' : 'grid.shrink');
  renderTransport();
}

/** Play / Stop / Pause / Resume, for what they work on. */
function renderTransport(): void {
  if (selected === null) return;
  const targets = targetsOf(true);
  const has = (readyState: unknown): boolean => targets.some((tile) => tile.player.readyState === readyState);
  byId<HTMLButtonElement>('play_button').disabled = targets.every((tile) => tile.active || tile.phase === 'refused');
  byId<HTMLButtonElement>('stop_button').disabled = !targets.some((tile) => tile.active);
  byId<HTMLButtonElement>('pause_button').disabled = !has(RTSPOverWebSocketPlayState.PLAYING);
  byId<HTMLButtonElement>('resume_button').disabled = !has(RTSPOverWebSocketPlayState.PAUSED);
}

function targetsOf(button: boolean): Tile[] {
  if (selected === null) return [];
  return button && byId<HTMLInputElement>('channel_grid_scope_all').checked ? tiles : [selected];
}

/** Play, Stop, Pause or Resume while the grid shows; false when it does not.
 *  `button`: the user's own click, which can be for all channels on the page. */
export function gridTransport(command: Command, button = false): boolean {
  const targets = targetsOf(button);
  targets.forEach((tile) => {
    try {
      tile[command]();
    } catch (error) {
      console.error('channel grid:', command, error);
    }
  });
  return targets.length > 0;
}

/** Shows the page with `channel`, which gets selected. */
function showPage(channel: number): void {
  const page = pageStart(channel - 1, layout.tiles);
  if (selected === null || page !== first) fillPage(page, channel);
  else select(tiles.find((tile) => tile.channel.number === channel)!);
}

/** A channel that stays on the page plays on; only the others start or stop. */
function fillPage(page: number, channel: number): void {
  const shown = channels.slice(page, page + layout.tiles);
  const before = tiles;
  const kept = before.filter((tile) => shown.includes(tile.channel));
  const staysSelected = selected !== null && selected.channel.number === channel && kept.includes(selected);
  const sound = !staysSelected && selected !== null && silence(selected.player);
  if (!staysSelected) selected = null; // that player may go away
  enlarged = null;
  largeChannel = channel;
  first = page;
  const slots = Array.from({ length: LARGE_TILE_COUNT }, (_, index) => index + 2).filter((slot) => !kept.some((tile) => tile.slot === slot));
  tiles = shown.map((entry) => kept.find((tile) => tile.channel === entry) ?? new Tile(entry, slots.shift()!));
  before.filter((tile) => !kept.includes(tile)).forEach((tile) => tile.dispose());
  kept.forEach((tile) => tile.useProfile(profileFor(tile.channel)));
  tiles.forEach((tile, index) => { tile.element.style.order = String(index); }); // never moved: it would stop
  const added = tiles.filter((tile) => !kept.includes(tile));
  byId('channel_grid').append(...added.map((tile) => tile.element));
  byId('player_list').replaceChildren(...tiles.map((tile) => createEl('option', { value: tile.player.id, text: tile.player.id })));
  if (staysSelected) {
    showPlayer(selected!.player.id);
    render();
  } else {
    select(tiles.find((tile) => tile.channel.number === channel)!);
  }
  added.forEach((tile) => tile.play());
  if (sound) {
    if (kept.includes(selected!)) giveSound(selected!.player);
    else soundFor = selected!.player;
  }
}

function offerLayouts(): void {
  const offered = gridLayouts(channels.length, narrow.matches);
  layout = offered.find(({ id }) => id === wantedLayout) ?? offered.find(({ id }) => id === DEFAULT_LAYOUT)!;
  byId('channel_grid_layout').querySelectorAll('input').forEach((radio) => {
    radio.disabled = !offered.some(({ id }) => id === radio.value);
    byId('channel_grid_layout').querySelector<HTMLElement>(`label[for="${radio.id}"]`)!.hidden = radio.disabled;
  });
  layoutSwitch.setValue(layout.id);
}

/** The selected channel stays on the page. */
function applyLayout(): void {
  if (selected === null) return;
  const before = layout;
  offerLayouts();
  if (layout !== before) fillPage(pageStart(selected.channel.number - 1, layout.tiles), selected.channel.number);
}

function openChannelGrid(): void {
  if (selected !== null) return;
  channels = connectedChannels();
  if (channels.length === 0) return;
  const main = mainPlayer();
  silence(main);
  try {
    if (main.readyState !== RTSPOverWebSocketPlayState.STOPPED) main.stop();
  } catch (error) {
    console.error(error);
  }
  main.player = null; // built for its channel and profile of now
  turns = new LoginTurns();
  first = 0;
  offerLayouts();
  scopeSwitch.setValue('selected');
  setVisible(true);
  showPage(Math.min(Math.max(1, Number(main.channel) || 1), channels.length));
}

function setVisible(visible: boolean): void {
  (mainPlayer().closest('.video') as HTMLElement).hidden = visible;
  byId('channel_grid').hidden = !visible;
  byId('channel_grid_bar').hidden = !visible;
  byId('multi_channels').setAttribute('aria-pressed', String(visible));
  setChannelGridLayout(visible);
}

/** Back to the page's own player, with the selected channel. `leaving`: the
 *  connection changes or ends, so that player keeps its own channel. */
export function closeChannelGrid({ leaving = false, resume = false } = {}): void {
  if (selected === null) return;
  const { channel } = selected;
  const wasActive = selected.active;
  const before = tiles;
  const sound = silence(selected.player);
  selected = null;
  enlarged = null;
  soundFor = null;
  tiles = [];
  const main = mainPlayer();
  byId('player_list').replaceChildren(createEl('option', { value: main.id, text: main.id }));
  if (!leaving) {
    main.channel = channel.number;
    setProfile(main, channel.full);
  }
  showPlayer(main.id);
  before.forEach((tile) => tile.dispose());
  setVisible(false);
  if (leaving) return;
  applyChannelCapabilities(main, state.deviceInformation.attributes);
  if (resume && wasActive) {
    play();
    if (sound) soundFor = main;
  }
}

function remember(open: boolean): void {
  try { localStorage.setItem(OPEN_KEY, open ? 'on' : 'off'); } catch { /* storage blocked */ }
}

/** Connect would play one channel now. True: the grid opened instead, because
 *  it was open the last time. */
export function openRememberedChannelGrid(): boolean {
  let stored: string | null = null;
  try { stored = localStorage.getItem(OPEN_KEY); } catch { /* storage blocked */ }
  if (stored !== 'on' || isTourRunning() || !byId<HTMLInputElement>('live_radio').checked) return false;
  openChannelGrid();
  return selected !== null;
}

/** #player_list. False: the grid is closed, or it is another player. */
export function selectGridPlayer(id: string): boolean {
  const tile = tiles.find((one) => one.player.id === id);
  if (tile !== undefined) select(tile);
  return tile !== undefined;
}

/** #channel. False: the grid is closed. */
export function selectGridChannel(channel: number): boolean {
  if (selected === null || !channels.some((entry) => entry.number === channel)) return false;
  showPage(channel);
  return true;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || enlarged === null || event.defaultPrevented || document.fullscreenElement !== null) return;
  if (Array.from(document.querySelectorAll<HTMLElement>('.modal-popup')).some((modal) => modal.style.display === 'block')) return;
  if (event.target instanceof Element && event.target.closest('input, select, textarea') !== null) return;
  setEnlarged(null);
}

export function setupChannelGrid(): void {
  mainPlayerId = document.querySelector('#video-panel rtsp-over-websocket')!.id;
  const button = byId('multi_channels');
  button.addEventListener('click', () => {
    const open = selected === null;
    remember(open);
    if (open) openChannelGrid();
    else closeChannelGrid({ resume: true });
  });
  const renderButton = (): void => {
    button.hidden = selected === null && (!byId<HTMLInputElement>('live_radio').checked || connectedChannels().length === 0);
  };
  subscribeConnectionPhase(renderButton);
  document.querySelectorAll('input[name="play_type"]').forEach((radio) => radio.addEventListener('change', renderButton));
  byId('channel_grid_previous').addEventListener('click', () => showPage(first + 1 - layout.tiles));
  byId('channel_grid_next').addEventListener('click', () => showPage(first + 1 + layout.tiles));
  byId('channel_grid_enlarge').addEventListener('click', () => setEnlarged(enlarged === null ? selected : null));
  scopeSwitch = mountSwitch({
    containerId: 'channel_grid_scope',
    variant: 'segmented',
    options: [{ value: 'selected', label: t('grid.scopeSelected') }, { value: 'all', label: t('grid.scopeAll') }],
    onChange: renderTransport,
  });
  try {
    const stored = localStorage.getItem(LAYOUT_KEY);
    if (GRID_LAYOUTS.some(({ id }) => id === stored)) wantedLayout = stored!;
  } catch { /* storage blocked */ }
  layoutSwitch = mountSwitch({
    containerId: 'channel_grid_layout',
    variant: 'segmented',
    options: GRID_LAYOUTS.map(({ id, label }) => ({ value: id, label })),
    onChange: (value) => {
      wantedLayout = value;
      try { localStorage.setItem(LAYOUT_KEY, value); } catch { /* storage blocked */ }
      applyLayout();
    },
  });
  narrow.addEventListener('change', applyLayout);
  document.addEventListener('keydown', onKeyDown);

  const tileOf = (event: any): Tile | undefined => tiles.find((tile) => tile.player === event?.target);
  subscribePlayerEvent('statechange', (event) => tileOf(event)?.onStateChange(event.detail?.readyState));
  subscribePlayerEvent('error', (event) => tileOf(event)?.onError(event.detail?.error));
  subscribePlayerEvent('statistics', (event) => tileOf(event)?.onStatistics(event.detail?.statistics));
  subscribePlayerEvent('timestamp', (event) => {
    tileOf(event)?.onPicture();
    if (soundFor === null || event.target !== soundFor || soundFor.isplay !== true) return;
    soundFor = null;
    if (event.target === state.getSelectedPlayer()) unmute(event.target);
  });
  onLocaleChanged(() => {
    if (selected === null) return;
    tiles.forEach((tile) => { tile.element.querySelector('.multi-view-name')!.textContent = t('multi.channel', { channel: tile.channel.number }); });
    render();
  });
}
