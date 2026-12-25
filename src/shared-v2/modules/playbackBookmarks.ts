// Playback bookmarks -- SRS FR-7.11 (ROADMAP F30): positions in a recording
// with a note, kept in this browser.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { toCsv } from '../../nodejs/csv';
import { setupDialog, type DialogController } from './dialog';
import { csvFileName, downloadCsv } from './discoveryExport';
import { getPlaybackPosition, playFromInstant, type PlaybackPosition } from './playback';
import { formatPlaybackTime } from './playbackTimeZone';
import { state } from './state';

interface Bookmark {
  /** The instant, ISO 8601 UTC. */
  time: string;
  device: string;
  /** 1-based, as shown on the page. */
  channel: string;
  note: string;
}

const STORAGE_KEY = 'wisenet-playback-bookmarks';
const MAX_BOOKMARKS = 2000;
const MAX_NOTE = 500;

let bookmarks: Bookmark[] = [];
let dialog: DialogController;
/** Fixed when the dialog opens: the recording goes on while a note is typed. */
let position: PlaybackPosition | null = null;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function load(): Bookmark[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((b) => b && typeof b.device === 'string' && !Number.isNaN(Date.parse(b.time)))
      .map((b) => ({ time: new Date(b.time).toISOString(), device: b.device, channel: String(b.channel ?? '1'), note: String(b.note ?? '') }));
  } catch {
    return [];
  }
}

function store(list: Bookmark[]): boolean {
  const sorted = [...list].sort((a, b) => b.time.localeCompare(a.time));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    byId('bookmark_message').textContent = t('saved.storageFailed');
    return false;
  }
  bookmarks = sorted;
  byId('bookmark_message').textContent = '';
  render();
  return true;
}

function currentTarget(): { device: string; channel: string } {
  const player = state.getSelectedPlayer();
  return { device: String(player?.hostname ?? ''), channel: String(player?.channel ?? '1') };
}

function goTo(bookmark: Bookmark): void {
  dialog.close();
  playFromInstant(new Date(bookmark.time));
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function render(): void {
  const target = currentTarget();
  byId('bookmark_position').textContent = position === null
    ? t('bookmark.noPosition')
    : `${formatPlaybackTime(position.at, 'YYYY-MM-DD HH:mm:ss')} · ${position.device} · ${t('player.channel')} ${position.channel}`;
  byId<HTMLButtonElement>('bookmark_add').disabled = position === null || bookmarks.length >= MAX_BOOKMARKS;
  byId('bookmark_empty').hidden = bookmarks.length > 0;
  byId<HTMLButtonElement>('bookmark_export').disabled = bookmarks.length === 0;
  document.querySelector('#bookmark_table tbody')!.replaceChildren(...bookmarks.map((bookmark) => {
    const tr = document.createElement('tr');
    [formatPlaybackTime(new Date(bookmark.time), 'YYYY-MM-DD HH:mm:ss'), bookmark.device, bookmark.channel, bookmark.note].forEach((text) => {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    });
    const actions = document.createElement('td');
    const go = button(t('bookmark.goTo'), () => goTo(bookmark));
    if (bookmark.device !== target.device || bookmark.channel !== target.channel) {
      go.disabled = true;
      go.title = t('bookmark.otherDevice', { device: `${bookmark.device} (${t('player.channel')} ${bookmark.channel})` });
    }
    actions.append(go, button(t('bookmark.delete'), () => store(bookmarks.filter((other) => other !== bookmark))));
    tr.append(actions);
    return tr;
  }));
}

function add(): void {
  if (position === null) return;
  const note = byId<HTMLInputElement>('bookmark_note');
  if (store([...bookmarks, {
    time: position.at.toISOString(), device: position.device, channel: position.channel, note: note.value.trim().slice(0, MAX_NOTE),
  }])) note.value = '';
}

function exportCsv(): void {
  downloadCsv(csvFileName('wisenet-bookmarks', new Date()), toCsv(
    ['UTC', 'Time', 'Device', 'Channel', 'Note'],
    bookmarks.map((b) => [b.time, formatPlaybackTime(new Date(b.time), 'YYYY-MM-DD HH:mm:ss'), b.device, b.channel, b.note]),
  ));
}

export function setupPlaybackBookmarks(): void {
  bookmarks = load();
  dialog = setupDialog('bookmark_modal');
  byId('bookmark_button').addEventListener('click', () => {
    position = getPlaybackPosition();
    byId('bookmark_message').textContent = '';
    dialog.open(byId('bookmark_note'));
    render();
  });
  byId('bookmark_form').addEventListener('submit', (event) => {
    event.preventDefault();
    add();
  });
  byId('bookmark_export').addEventListener('click', exportCsv);
  onLocaleChanged(render);
}
