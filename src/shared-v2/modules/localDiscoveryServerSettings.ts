// FR-12.11 (src/shared-v2/-only, extension only): settings for the opt-in
// local WebSocket discovery server, as a section appended to the ⚙️ Settings
// dashboard's #settings_form.
//
// The server itself runs in the native host (wisenet-udp-host.ts) and is
// started/stopped by background.ts from the `localDiscoveryServer` key in
// chrome.storage.local; this module only edits that key and shows the
// `localDiscoveryServerStatus` background.ts keeps in chrome.storage.session.
// Unlike the rest of the dashboard (localStorage), this setting has to reach
// the service worker, which has no localStorage -- see
// docs/local-ws-discovery-server/DESIGN.md.
//
// Not mounted at all outside the extension (IS_EXTENSION false): there is no
// native host there, and the nodejs example server already IS a WS /discover
// server.

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'localDiscoveryServer';
const STATUS_KEY = 'localDiscoveryServerStatus';
const DEFAULT_PORT = 47711;
// Same defaults as background.ts's LOCAL_DISCOVERY_SERVER_DEFAULTS.
const DEFAULT_ALLOWED_ORIGINS = ['http://my.localhost', 'https://melchi45.github.io'];

interface LocalDiscoveryServerSettings {
  enabled: boolean;
  port: number;
  allowedOrigins: string[];
  token: string;
}

function normalizeSettings(raw: any): LocalDiscoveryServerSettings {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: value.enabled === true,
    port: Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535 ? value.port : DEFAULT_PORT,
    allowedOrigins: Array.isArray(value.allowedOrigins)
      ? value.allowedOrigins.filter((origin: unknown) => typeof origin === 'string' && origin.trim() !== '')
      : DEFAULT_ALLOWED_ORIGINS.slice(),
    token: typeof value.token === 'string' ? value.token : '',
  };
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Pure: the status line text for a stored status + the enabled setting. */
export function describeLocalDiscoveryServerStatus(status: any, enabled: boolean): string {
  if (!enabled) {
    return 'Off';
  }
  if (!status || typeof status.state !== 'string') {
    return 'Waiting for the native host (automatic discovery must be on)';
  }
  switch (status.state) {
    case 'running':
      return `Running on ws://127.0.0.1:${status.port}/discover`;
    case 'starting':
      return `Starting on port ${status.port}...`;
    case 'waiting-for-host':
      return 'Waiting for the native host (automatic discovery must be on)';
    case 'error':
      return status.code === 'EADDRINUSE'
        ? 'Port already in use (another browser or program is using it)'
        : `Error: ${status.message || status.code || 'unknown'}`;
    default:
      return 'Off';
  }
}

function makeRow(labelText: string, input: HTMLElement, inputId: string): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  label.htmlFor = inputId;
  label.textContent = labelText;
  row.append(label, input);
  return row;
}

/** Idempotent; a no-op outside the extension or without chrome.storage. */
export function mountLocalDiscoveryServerSettings(containerId: string): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return;
  }
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_local_discovery_server') !== null) {
    return;
  }

  const section = document.createElement('div');
  section.id = 'settings_local_discovery_server';
  section.className = 'sd-settings-section';

  const heading = document.createElement('h3');
  heading.textContent = 'Local WebSocket discovery server';

  const enabledInput = document.createElement('input');
  enabledInput.type = 'checkbox';
  enabledInput.id = 'settings_lds_enabled';

  const portInput = document.createElement('input');
  portInput.type = 'number';
  portInput.id = 'settings_lds_port';
  portInput.min = '1024';
  portInput.max = '65535';
  portInput.step = '1';

  const originsInput = document.createElement('textarea');
  originsInput.id = 'settings_lds_allowed_origins';
  originsInput.rows = 3;
  originsInput.placeholder = 'One origin per line, e.g. https://example.com';

  const tokenInput = document.createElement('input');
  tokenInput.type = 'text';
  tokenInput.id = 'settings_lds_token';
  tokenInput.readOnly = true;
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.id = 'settings_lds_token_copy';
  copyButton.textContent = 'Copy';
  const regenerateButton = document.createElement('button');
  regenerateButton.type = 'button';
  regenerateButton.id = 'settings_lds_token_regenerate';
  regenerateButton.textContent = 'Regenerate';
  const tokenControls = document.createElement('div');
  tokenControls.className = 'sd-settings-inline';
  tokenControls.append(tokenInput, copyButton, regenerateButton);

  const statusText = document.createElement('p');
  statusText.id = 'settings_lds_status';
  statusText.className = 'sd-settings-status';

  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  hint.textContent = 'Sends discovered devices to other programs over ws://127.0.0.1:<port>/discover, alongside the extension\'s own channels. '
    + 'Browser pages must be listed under Allowed origins; programs without an Origin header (desktop apps, scripts) connect with ?token=<token>. '
    + 'Runs only while automatic discovery is on.';

  section.append(
    heading,
    makeRow('Enable server', enabledInput, enabledInput.id),
    makeRow('Port', portInput, portInput.id),
    makeRow('Allowed origins', originsInput, originsInput.id),
    makeRow('Token', tokenControls, tokenInput.id),
    statusText,
    hint,
  );
  container.append(section);

  let current: LocalDiscoveryServerSettings = normalizeSettings(null);
  let lastStatus: any = null;

  function render(): void {
    enabledInput.checked = current.enabled;
    portInput.value = String(current.port);
    originsInput.value = current.allowedOrigins.join('\n');
    tokenInput.value = current.token;
    statusText.textContent = 'Status: ' + describeLocalDiscoveryServerStatus(lastStatus, current.enabled);
  }

  function save(next: LocalDiscoveryServerSettings): void {
    current = next;
    chrome.storage.local.set({ [SETTING_KEY]: next });
    render();
  }

  function saveFromInputs(): void {
    const port = Number(portInput.value);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      return; // Same "ignore incomplete/invalid input" rule as the rest of the dashboard.
    }
    const allowedOrigins = originsInput.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '');
    save({ enabled: enabledInput.checked, port, allowedOrigins, token: current.token || generateToken() });
  }

  enabledInput.addEventListener('change', saveFromInputs);
  portInput.addEventListener('change', saveFromInputs);
  originsInput.addEventListener('change', saveFromInputs);
  regenerateButton.addEventListener('click', () => {
    // background.ts sees the change and restarts the server with the new
    // token, which drops every currently connected client.
    save(Object.assign({}, current, { token: generateToken() }));
  });
  copyButton.addEventListener('click', () => {
    if (current.token !== '' && navigator.clipboard) {
      navigator.clipboard.writeText(current.token).catch(() => { /* clipboard denied; the field is selectable */ });
    }
  });

  chrome.storage.local.get({ [SETTING_KEY]: null }, (data: any) => {
    current = normalizeSettings(data[SETTING_KEY]);
    render();
  });
  if (chrome.storage.session) {
    chrome.storage.session.get({ [STATUS_KEY]: null }, (data: any) => {
      lastStatus = data[STATUS_KEY];
      render();
    });
  }
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) {
      current = normalizeSettings(changes[SETTING_KEY].newValue);
      render();
    } else if (areaName === 'session' && STATUS_KEY in changes) {
      lastStatus = changes[STATUS_KEY].newValue;
      render();
    }
  });
  render();
}
