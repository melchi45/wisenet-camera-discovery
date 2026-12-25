// The built extension (dist/chrome-extension/) in a real Chromium, with the
// real native messaging host (ROADMAP M2, tests/extension/). Separate from
// playwright.config.ts: that suite drives the Node.js target's pages and needs
// three web servers this one doesn't. Needs `npm run build` first.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/extension',
  // One browser profile, one UDP port (7711) and one local WebSocket port.
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 45000,
});
