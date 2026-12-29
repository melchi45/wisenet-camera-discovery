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

import { onLocaleChanged, t, translateAttribute, translateElement, type MessageKey } from '../../component/i18n/i18n';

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
    return t('settings.lds.off');
  }
  if (!status || typeof status.state !== 'string') {
    return t('settings.lds.waitingForHost');
  }
  switch (status.state) {
    case 'running':
      return t('settings.lds.running', { port: status.port });
    case 'starting':
      return t('settings.lds.starting', { port: status.port });
    case 'waiting-for-host':
      return t('settings.lds.waitingForHost');
    case 'error':
      return status.code === 'EADDRINUSE'
        ? t('settings.lds.portInUse')
        : t('settings.lds.error', { message: status.message || status.code || 'unknown' });
    default:
      return t('settings.lds.off');
  }
}

/** True when the native host keeps the token in a file for MCP servers, so the
 *  copied settings need none. False for an older host, or if it could not write it. */
const findsToken = (status: any): boolean => status?.mcp?.tokenFile === true;

/** How an AI app starts the native host as a client of this server (ROADMAP
 *  F37), or null while the host has not said where it is. */
function mcpProgram(status: any, token: string): { command: string; args: string[]; env?: Record<string, string> } | null {
  const { command, args } = status?.mcp ?? {};
  if (status?.state !== 'running' || token === '' || typeof command !== 'string' || !Array.isArray(args)) return null;
  if (findsToken(status)) return { command, args };
  const env: Record<string, string> = { WISENET_DISCOVERY_TOKEN: token };
  if (status.port !== DEFAULT_PORT) env.WISENET_DISCOVERY_PORT = String(status.port);
  return { command, args, env };
}

/** The JSON that many AI apps take. */
export function buildMcpConfig(status: any, token: string): string | null {
  const program = mcpProgram(status, token);
  return program === null ? null : JSON.stringify({ mcpServers: { wisenet: program } }, null, 2);
}

/** The same as a command for Claude Code. One form for PowerShell, cmd and bash:
 *  PowerShell takes a plain -- away, and cmd knows no single quotes. */
export function buildClaudeCommand(status: any, token: string): string | null {
  const program = mcpProgram(status, token);
  if (program === null) return null;
  const windows = /^([a-z]:|\\\\)/i.test(program.command);
  const quote = (text: string) => {
    if (/^[\w./=:-]+$/.test(text) && text !== '--') return text;
    // In double quotes $ and ` still mean something to PowerShell and bash.
    if (!/[$`"]/.test(text) && (windows || !/[\\!]/.test(text))) return `"${text}"`;
    return windows ? `'${text.replace(/'/g, "''")}'` : `'${text.replace(/'/g, "'\\''")}'`;
  };
  const env = Object.entries(program.env ?? {}).flatMap(([name, value]) => ['--env', `${name}=${value}`]);
  return ['claude', 'mcp', 'add', 'wisenet', '--scope', 'user', ...env, '--', program.command, ...program.args].map(quote).join(' ');
}

/** The same for an app that takes an address (MCP over HTTP), or null while the
 *  host has not said that it has one. */
export function buildMcpHttpConfig(status: any, token: string): string | null {
  const path = status?.mcp?.path;
  if (status?.state !== 'running' || token === '' || typeof path !== 'string') return null;
  const url = `http://127.0.0.1:${status.port}${path}`;
  return JSON.stringify({ mcpServers: { wisenet: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
}

function makeRow(labelKey: MessageKey, input: HTMLElement, inputId: string): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  label.htmlFor = inputId;
  translateElement(label, labelKey);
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

  let current: LocalDiscoveryServerSettings = normalizeSettings(null);
  let lastStatus: any = null;

  /** A button that copies MCP settings, with its hint. */
  function makeMcpCopy(id: string, build: (status: any, token: string) => string | null, copied: (status: any) => MessageKey) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `${id}_copy`;
    translateElement(button, 'settings.lds.copy');
    const hint = document.createElement('p');
    hint.id = `${id}_hint`;
    hint.className = 'sd-settings-hint';
    hint.setAttribute('role', 'status');
    button.addEventListener('click', () => {
      const config = build(lastStatus, current.token);
      if (config === null || !navigator.clipboard) return;
      const message = copied(lastStatus);
      navigator.clipboard.writeText(config).then(() => {
        hint.textContent = t(message);
      }).catch(() => { /* clipboard denied */ });
    });
    const render = (running: boolean, off: MessageKey, ready: MessageKey) => {
      button.disabled = !running || build(lastStatus, current.token) === null;
      hint.textContent = t(!running ? off : button.disabled ? 'network.oldHost' : ready);
    };
    return { button, hint, render };
  }

  const section = document.createElement('div');
  section.id = 'settings_local_discovery_server';
  section.className = 'sd-settings-section';

  const heading = document.createElement('h3');
  translateElement(heading, 'settings.lds.heading');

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
  translateAttribute(originsInput, 'placeholder', 'settings.lds.allowedOriginsPlaceholder');

  const tokenInput = document.createElement('input');
  tokenInput.type = 'text';
  tokenInput.id = 'settings_lds_token';
  tokenInput.readOnly = true;
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.id = 'settings_lds_token_copy';
  translateElement(copyButton, 'settings.lds.copy');
  const regenerateButton = document.createElement('button');
  regenerateButton.type = 'button';
  regenerateButton.id = 'settings_lds_token_regenerate';
  translateElement(regenerateButton, 'settings.lds.regenerate');
  const tokenControls = document.createElement('div');
  tokenControls.className = 'sd-settings-inline';
  tokenControls.append(tokenInput, copyButton, regenerateButton);

  const statusText = document.createElement('p');
  statusText.id = 'settings_lds_status';
  statusText.className = 'sd-settings-status';

  const mcp = makeMcpCopy('settings_lds_mcp', buildMcpConfig, (status) => (findsToken(status) ? 'settings.lds.mcpCopiedNoToken' : 'settings.lds.mcpCopied'));
  const claude = makeMcpCopy('settings_lds_mcp_claude', buildClaudeCommand,
    (status) => (findsToken(status) ? 'settings.lds.mcpClaudeCopied' : 'settings.lds.mcpClaudeCopiedToken'));
  const mcpHttp = makeMcpCopy('settings_lds_mcp_http', buildMcpHttpConfig, () => 'settings.lds.mcpCopied');

  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'settings.lds.hint');

  section.append(
    heading,
    makeRow('settings.lds.enabled', enabledInput, enabledInput.id),
    makeRow('settings.lds.port', portInput, portInput.id),
    makeRow('settings.lds.allowedOrigins', originsInput, originsInput.id),
    makeRow('settings.lds.token', tokenControls, tokenInput.id),
    statusText,
    hint,
    makeRow('settings.lds.mcp', mcp.button, mcp.button.id),
    mcp.hint,
    makeRow('settings.lds.mcpClaude', claude.button, claude.button.id),
    claude.hint,
    makeRow('settings.lds.mcpHttp', mcpHttp.button, mcpHttp.button.id),
    mcpHttp.hint,
  );
  container.append(section);

  function render(): void {
    enabledInput.checked = current.enabled;
    portInput.value = String(current.port);
    originsInput.value = current.allowedOrigins.join('\n');
    tokenInput.value = current.token;
    statusText.textContent = t('settings.lds.status', { status: describeLocalDiscoveryServerStatus(lastStatus, current.enabled) });
    const running = current.enabled && lastStatus?.state === 'running';
    mcp.render(running, 'settings.lds.mcpOff', findsToken(lastStatus) ? 'settings.lds.mcpHintNoToken' : 'settings.lds.mcpHint');
    claude.render(running, 'settings.lds.mcpOff', 'settings.lds.mcpClaudeHint');
    mcpHttp.render(running, 'settings.lds.mcpHttpHint', 'settings.lds.mcpHttpHint');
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
  // The status line is built from state, so it re-renders on a language
  // change; the rest is marked by translateElement().
  onLocaleChanged(render);
  render();
}
