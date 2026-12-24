// FR-1.5 (src/shared-v2/-only): static demo banner for the GitHub Pages build.
//
// .github/workflows/pages.yml builds with WISENET_STATIC_DEMO=1, which
// vite.config.ts turns into the compile-time constant below. Every other
// build (npm run build/start, CI, the extension) compiles it to `false`, so
// this module is inert there and the Playwright suite never sees the banner.
//
// GitHub Pages only serves static files: there is no examples/server.ts behind
// the page, so socket.ts's `/discover` WebSocket and toolbar.ts's `/settings`
// fetch both fail, and an https:// page cannot reach http:// cameras (mixed
// content). The banner says so instead of leaving an empty discovery table
// unexplained, and (FR-4.12.6) points at the ⚙️ certificate step an https://
// camera needs. Since FR-1.6 the device list can still come from the installed
// extension (extensionBridge.ts), and the banner text follows that
// connection's state. It sits inside #app_header (not as a new <body>
// sibling), so the header/#container height budget in window.css is unchanged.

declare const __WISENET_STATIC_DEMO__: boolean;
declare var IS_EXTENSION: boolean;

/** True only in the GitHub Pages build, outside the extension. */
export function isStaticDemo(): boolean {
  return __WISENET_STATIC_DEMO__ && !IS_EXTENSION;
}

export type StaticDemoBannerState = 'unavailable' | 'connected' | 'connected-ws' | 'disconnected';

// FR-4.12.6: an https:// camera is reachable from this https:// page once the
// browser trusts its certificate (the camera answers CORS for the Pages
// origin); an http:// camera is mixed content and never is.
const CAMERA_TEXT =
  'To connect to an https:// camera, accept its certificate first (⚙️ → Camera certificate) and allow ' +
  'local network access when the browser asks; http:// cameras cannot be reached from this page.';

const BANNER_TEXT: Record<StaticDemoBannerState, string> = {
  unavailable:
    'Static demo (GitHub Pages): device discovery is not available here. ' +
    'Install the Wisenet Chrome/Edge extension (and, for other browsers, turn on its Local WebSocket ' +
    'discovery server) to list devices here, or use "npm run start" on your LAN. ' + CAMERA_TEXT,
  connected:
    'Static demo (GitHub Pages): device list and discovery come from the Wisenet extension. ' + CAMERA_TEXT,
  'connected-ws':
    'Static demo (GitHub Pages): device list and discovery come from the local WebSocket discovery ' +
    'server (ws://127.0.0.1). ' + CAMERA_TEXT,
  disconnected:
    'Static demo (GitHub Pages): disconnected. Click Start Discovery to reconnect. ' + CAMERA_TEXT,
};

export function setupStaticDemoBanner(): void {
  if (!isStaticDemo()) {
    return;
  }
  const header = document.getElementById('app_header');
  const title = header?.querySelector('h1');
  if (!header || !title) {
    return;
  }
  const banner = document.createElement('p');
  banner.id = 'static_demo_banner';
  banner.setAttribute('role', 'note');
  banner.dataset.state = 'unavailable';
  banner.textContent = BANNER_TEXT.unavailable;
  Object.assign(banner.style, {
    flex: '1 1 auto',
    margin: '0 12px',
    padding: '4px 10px',
    fontSize: '0.85rem',
    borderRadius: '4px',
    border: '1px solid #d4a017',
    background: 'rgba(212, 160, 23, 0.15)',
  });
  title.after(banner);
}

export function setStaticDemoBannerState(state: StaticDemoBannerState): void {
  const banner = document.getElementById('static_demo_banner');
  if (banner === null) {
    return;
  }
  banner.dataset.state = state;
  banner.textContent = BANNER_TEXT[state];
}
