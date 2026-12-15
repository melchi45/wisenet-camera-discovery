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
// unexplained. It sits inside #app_header (not as a new <body> sibling), so
// the header/#container height budget in window.css is unchanged.

declare const __WISENET_STATIC_DEMO__: boolean;
declare var IS_EXTENSION: boolean;

export function setupStaticDemoBanner(): void {
  if (!__WISENET_STATIC_DEMO__ || IS_EXTENSION) {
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
  banner.textContent =
    'Static demo (GitHub Pages): device discovery and camera access are not available here. ' +
    'Use the Chrome/Edge extension or "npm run start" on your LAN.';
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
