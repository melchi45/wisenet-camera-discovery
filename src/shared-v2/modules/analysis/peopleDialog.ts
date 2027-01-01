// Video analysis: "People seen" (FR-10), extension only. The user chooses somebody;
// who looks alike on the other cameras is shown with a percentage.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { hasModel } from './models';
import { forgetPeople, isComparing, onPeopleChanged, people, peopleProblem } from './peopleSeen';
import type { Seen } from './people';

declare var IS_EXTENSION: boolean;

type Person = Seen<HTMLCanvasElement>;

const OPEN_BUTTONS = ['analysis_people', 'multi_view_people'];
let dialog: DialogController;
let chosen: number | null = null;
let isModelHere = true;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const timeText = ({ first, last }: Person): string => [...new Set([first, last].map((time) => time.toLocaleTimeString()))].join(' – ');

function line(text: string, className = ''): HTMLElement {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

/** What is in it; the element stays, and with it the keyboard focus. */
function fillCard(card: HTMLElement, person: Person, likeness?: number): void {
  const key = [person.area, person.last.getTime(), likeness ?? '', document.documentElement.lang].join();
  if (card.dataset.key === key) return;
  card.dataset.key = key;
  const picture = document.createElement('canvas');
  [picture.width, picture.height] = [person.picture.width, person.picture.height];
  picture.getContext('2d')!.drawImage(person.picture, 0, 0);
  picture.setAttribute('aria-hidden', 'true');
  card.replaceChildren(picture, ...(likeness === undefined ? [] : [line(t('people.likeness', { percent: Math.round(likeness * 100) }), 'person-likeness')]), line(person.name), line(timeText(person)));
}

/** Changes only what is different. */
function fillList(list: HTMLElement, persons: readonly { person: Person; likeness?: number }[], tag: 'button' | 'div'): void {
  const cards = new Map(Array.from(list.children, (card) => [(card as HTMLElement).dataset.id, card as HTMLElement]));
  persons.forEach(({ person, likeness }, i) => {
    let card = cards.get(String(person.id));
    cards.delete(String(person.id));
    if (card === undefined) {
      card = document.createElement(tag);
      card.className = 'person-card';
      card.dataset.id = String(person.id);
      if (card instanceof HTMLButtonElement) card.type = 'button';
    }
    fillCard(card, person, likeness);
    if (list.children[i] !== card) list.insertBefore(card, list.children[i] ?? null);
    if (tag === 'button') card.setAttribute('aria-pressed', String(person.id === chosen));
  });
  cards.forEach((card) => card.remove());
}

function renderCameras(all: readonly Person[]): string {
  const select = byId<HTMLSelectElement>('people_camera');
  const names = new Map(all.map(({ camera, name }) => [camera, name]));
  const wanted = names.has(select.value) ? select.value : '';
  const options = [['', t('people.allCameras')], ...names].map(([value, text]) => new Option(text, value));
  if (options.map(({ value, text }) => value + text).join('\n') !== Array.from(select.options, ({ value, text }) => value + text).join('\n')) select.replaceChildren(...options);
  select.value = wanted;
  return wanted;
}

function render(): void {
  for (const id of OPEN_BUTTONS) byId(id).hidden = !isComparing();
  if (!dialog.isOpen()) return;
  const all = people.list();
  if (!all.some(({ id }) => id === chosen)) chosen = null;
  const camera = renderCameras(all);
  const listed = all.filter((person) => camera === '' || person.camera === camera);
  fillList(byId('people_list'), listed.map((person) => ({ person })), 'button');
  const similar = chosen === null ? [] : people.similar(chosen);
  byId('people_similar').hidden = chosen === null;
  fillList(byId('people_similar_list'), similar.map(({ seen, likeness }) => ({ person: seen, likeness })), 'div');
  byId('people_no_similar').hidden = similar.length > 0;
  let message = all.length === 0 ? t('people.none') : '';
  if (!isModelHere) message = t('people.noModel');
  else if (peopleProblem() !== '') message = t('people.failed', { reason: peopleProblem() });
  if (byId('people_message').textContent !== message) byId('people_message').textContent = message;
}

function open(): void {
  chosen = null;
  isModelHere = true;
  dialog.open(byId('people_camera'));
  render();
  void hasModel('people').then((isHere) => {
    isModelHere = isHere;
    render();
  });
}

export function setupPeopleDialog(): void {
  if (!IS_EXTENSION) return;
  // Closed, it keeps no pictures of its own.
  dialog = setupDialog('people_modal', () => {
    byId('people_list').replaceChildren();
    byId('people_similar_list').replaceChildren();
  });
  OPEN_BUTTONS.forEach((id) => byId(id).addEventListener('click', open));
  byId('people_camera').addEventListener('change', render);
  byId('people_forget').addEventListener('click', forgetPeople);
  byId('people_list').addEventListener('click', (event) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>('.person-card')?.dataset.id;
    if (id === undefined) return;
    chosen = Number(id);
    render();
  });
  onPeopleChanged(render);
  onLocaleChanged(render);
  render();
}
