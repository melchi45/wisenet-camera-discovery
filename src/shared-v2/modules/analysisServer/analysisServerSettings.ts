// "Analysis server" in the ⚙️ Settings dashboard (docs/video-analysis/ FR-11).

import { onLocaleChanged, t, translateElement, type MessageKey } from '../../../component/i18n/i18n';
import { connectServer, disconnectServer, onServerChanged, serverSettings, serverState } from './analysisServer';
import { serverAddress } from './serverAnswers';

declare var IS_EXTENSION: boolean;

const PREFIX = 'settings_server';

function fieldRow(name: string, type: string, key: MessageKey, value: string): { row: HTMLElement; input: HTMLInputElement } {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const input = document.createElement('input');
  input.id = `${PREFIX}_${name}`;
  input.type = type;
  input.value = value;
  input.autocomplete = 'off';
  const label = document.createElement('label');
  label.htmlFor = input.id;
  translateElement(label, key);
  row.append(label, input);
  return { row, input };
}

export function mountAnalysisServerSettings(containerId: string): void {
  const container = document.getElementById(containerId);
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || container === null || document.getElementById(PREFIX) !== null) return;
  const kept = serverSettings();
  const section = document.createElement('div');
  section.id = PREFIX;
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'server.heading');
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'server.hint');
  const address = fieldRow('address', 'text', 'server.address', kept.address);
  address.input.placeholder = 'http://192.168.0.10:3080';
  const email = fieldRow('email', 'text', 'server.email', kept.email);
  const password = fieldRow('password', 'password', 'server.password', '');
  password.input.autocomplete = 'new-password';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = `${PREFIX}_connect`;
  const status = document.createElement('p');
  status.id = `${PREFIX}_state`;
  status.className = 'sd-settings-hint';
  status.setAttribute('role', 'status');
  const list = document.createElement('ul');
  list.id = `${PREFIX}_cameras`;
  section.append(heading, hint, address.row, email.row, password.row, button, status, list);
  container.append(section);

  const fields = [address.input, email.input, password.input];
  let isWrong = false;
  const isRunning = (): boolean => ['connecting', 'connected', 'noAnswer'].includes(serverState().state);

  const render = (): void => {
    const { state, reason, cameras } = serverState();
    fields.forEach((input) => { input.disabled = isRunning(); });
    button.textContent = t(isRunning() ? 'server.disconnect' : 'server.connect');
    const texts: Record<typeof state, () => string> = {
      off: () => '', connecting: () => t('server.connecting'), connected: () => t('server.connected', { n: cameras.length }),
      noAnswer: () => t('server.noAnswer', { reason }), needsLogin: () => t('server.needsLogin'), refused: () => t('server.refused'),
    };
    const text = isWrong ? t('server.wrongAddress') : texts[state]();
    if (status.textContent !== text) status.textContent = text; // told once, not with every answer
    list.replaceChildren(...(state === 'connected' ? cameras : []).map(({ name, address: at, isOnline }) => {
      const item = document.createElement('li');
      item.textContent = `${name}${at === '' ? '' : ` (${at})`} · ${t(isOnline ? 'server.online' : 'server.offline')}`;
      return item;
    }));
  };

  const connect = (): void => {
    const origin = serverAddress(address.input.value);
    isWrong = origin === null;
    if (origin === null) {
      render();
      return;
    }
    address.input.value = origin;
    connectServer(origin, email.input.value.trim(), password.input.value);
    password.input.value = '';
  };
  button.addEventListener('click', () => {
    if (isRunning()) disconnectServer();
    else connect();
  });
  fields.forEach((input) => input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    connect();
  }));
  onServerChanged(render);
  onLocaleChanged(render);
  render();
  const origin = kept.isOn ? serverAddress(kept.address) : null;
  if (origin !== null) connectServer(origin, kept.email, '');
}
