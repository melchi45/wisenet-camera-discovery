// FR-4.12.6 (src/shared-v2/-only): help for a camera whose HTTPS certificate
// the browser does not trust.
//
// A self-signed camera certificate (or one issued for another name than the
// IP the page uses, net::ERR_CERT_COMMON_NAME_INVALID) makes the browser drop
// every SUNAPI request before page code sees a response, so fetch/XHR only
// reports a network error. That is the usual reason the GitHub Pages demo
// (https://melchi45.github.io) cannot reach a camera: the camera answers CORS
// for that origin correctly, but the certificate is refused first. No page code
// can override that; the user has to open the camera's address in a tab once
// and accept the certificate. This module gives that step a button in two
// places:
//
//  - next to a failed connection's hint, when the target is https:// and the
//    request never completed (connectionPanel.ts decides; it cannot tell a
//    refused certificate from an unreachable host, so the wording says "if");
//  - in the ⚙️ Settings dashboard (#settings_form), with an address field that
//    is refilled from the Connection card each time the dashboard opens.
//
// Opening the tab is all it does: nothing is fetched, stored or trusted here.
//
// A second browser gate applies to a page served from the internet: Chrome/Edge
// Local Network Access holds every request to a private address (192.168.x.x)
// until the user allows "access devices on your local network" for the site.
// Checked on the Pages origin in Edge Canary: with the certificate accepted but
// that permission not granted, attributes.cgi was held and then cancelled
// (net::ERR_ABORTED); with it granted, SUNAPI connected and live video played.
// No page API can grant it, so the hints only tell the user to allow it.

const ADDRESS_INPUT_ID = 'settings_camera_certificate_address';

/** Pure: a user-typed or Connection-card address -> the camera's https://
 *  origin to open, or null when it is not a usable host. Accepts "host",
 *  "host:port", "[v6]:port" and a pasted "http(s)://host[:port]/path" (the
 *  scheme and path are replaced: the certificate belongs to the origin). */
export function cameraCertificateUrl(address: string): string | null {
  let value = address.trim();
  if (value === '') {
    return null;
  }
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  value = value.split(/[/?#]/, 1)[0];
  if (value === '' || /[\s@\\]/.test(value)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL('https://' + value + '/');
  } catch {
    return null;
  }
  if (url.hostname === '') {
    return null;
  }
  return url.origin + '/';
}

/** Pure: the Connection card's host/port -> "host" or "host:port" for the
 *  address field. The port is only kept for an https target: an http port
 *  (80, 8080, ...) is not where the camera's certificate is served. */
export function cameraAddressFromTarget(target: { host: string; port: string; protocol: 'http' | 'https' }): string {
  const host = target.host.trim();
  if (host === '') {
    return '';
  }
  const bracketed = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const port = target.port.trim();
  return target.protocol === 'https' && port !== '' && port !== '443' ? `${bracketed}:${port}` : bracketed;
}

/** Opens the camera's https:// origin in a new tab. Returns false (and opens
 *  nothing) when the address is not usable. */
export function openCameraCertificatePage(address: string): boolean {
  const url = cameraCertificateUrl(address);
  if (url === null) {
    return false;
  }
  window.open(url, '_blank', 'noopener');
  return true;
}

function readConnectionTarget(): { host: string; port: string; protocol: 'http' | 'https' } {
  const host = (document.getElementById('hostname') as HTMLInputElement | null)?.value ?? '';
  const port = (document.getElementById('port') as HTMLInputElement | null)?.value ?? '';
  const https = (document.getElementById('https_radio') as HTMLInputElement | null)?.checked === true;
  return { host, port, protocol: https ? 'https' : 'http' };
}

/** Wires #camera_accept_certificate (window.html, under #connection_hint):
 *  opens the Connection card's current target. connectionPanel.ts shows and
 *  hides it. Idempotent. */
export function setupCameraCertificateAction(): void {
  const button = document.getElementById('camera_accept_certificate') as HTMLButtonElement | null;
  if (button === null || button.dataset.wired === 'true') {
    return;
  }
  button.dataset.wired = 'true';
  button.addEventListener('click', () => {
    openCameraCertificatePage(cameraAddressFromTarget({ ...readConnectionTarget(), protocol: 'https' }));
  });
}

/** Shows or hides the failed-connection button. */
export function setCameraCertificateActionVisible(visible: boolean): void {
  const button = document.getElementById('camera_accept_certificate');
  if (button !== null) {
    button.hidden = !visible;
  }
}

/** Appends the "Camera certificate" section to the ⚙️ dashboard's form.
 *  Mounted on every page (extension, nodejs, GitHub Pages). Idempotent. */
export function mountCameraCertificateSettings(containerId: string, settingsButtonId = 'settings_button'): void {
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_camera_certificate') !== null) {
    return;
  }

  const section = document.createElement('div');
  section.id = 'settings_camera_certificate';
  section.className = 'sd-settings-section';

  const heading = document.createElement('h3');
  heading.textContent = 'Camera certificate';

  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  label.htmlFor = ADDRESS_INPUT_ID;
  label.textContent = 'Camera address';
  const input = document.createElement('input');
  input.type = 'text';
  input.id = ADDRESS_INPUT_ID;
  input.placeholder = '192.168.0.10 or 192.168.0.10:443';
  input.autocomplete = 'off';
  input.spellcheck = false;
  // .sd-settings-row input is 100px, sized for numbers; an address needs more.
  input.style.width = '220px';
  row.append(label, input);

  const actions = document.createElement('div');
  actions.className = 'sd-settings-row';
  actions.style.justifyContent = 'flex-end';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'settings_camera_certificate_open';
  button.textContent = 'Open camera to accept certificate';
  actions.append(button);

  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  hint.textContent = 'An https:// camera with a self-signed certificate is blocked by the browser before this page '
    + 'can reach it. Open the camera here, choose Advanced → Proceed on the warning page, then come back and Connect. '
    + 'The browser keeps the exception for a while; repeat this if the connection fails again later. '
    + 'On a page served from the internet (such as GitHub Pages) the browser also asks once whether this site may '
    + 'access devices on your local network: allow it, or the connection is held until the request times out.';

  section.append(heading, row, actions, hint);
  container.append(section);

  function syncButton(): void {
    button.disabled = cameraCertificateUrl(input.value) === null;
  }

  function refillFromConnectionCard(): void {
    input.value = cameraAddressFromTarget(readConnectionTarget());
    syncButton();
  }

  input.addEventListener('input', syncButton);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      openCameraCertificatePage(input.value);
    }
  });
  button.addEventListener('click', () => {
    openCameraCertificatePage(input.value);
  });
  // The dashboard opens from this button; refill before the modal shows.
  document.getElementById(settingsButtonId)?.addEventListener('click', refillFromConnectionCard, { capture: true });
  refillFromConnectionCard();
}
