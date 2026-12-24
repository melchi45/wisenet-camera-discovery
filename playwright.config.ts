// Playwright config for the window-ui-equivalence suite -- see
// docs/window-ui/TC.md for the full test-case table this implements, and
// docs/window-ui/DESIGN.md/PRD.md for why this compares two pages
// (dist/legacy-preview/ vs. dist/shared-v2-preview/) rather than testing
// src/shared-v2/ in isolation. Requires `npm run build` first (it produces
// both) -- this config does not build them itself. The old side is
// dist/legacy-preview/, not dist/nodejs/examples/public/: `npm run build`
// overwrites the latter with the src/shared-v2/ page (see scripts/build.js's
// buildSharedV2()), which made both sides the same build.
import { defineConfig } from '@playwright/test';
import path from 'path';

export const MOCK_SUNAPI_PORT = 9301;
export const OLD_PORT = 9101;
export const NEW_PORT = 9102;
export const MOCK_SUNAPI_URL = `http://127.0.0.1:${MOCK_SUNAPI_PORT}`;
export const OLD_URL = `http://127.0.0.1:${OLD_PORT}`;
export const NEW_URL = `http://127.0.0.1:${NEW_PORT}`;

const repoRoot = __dirname;

export default defineConfig({
  testDir: 'tests/window-ui-equivalence',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 30000,
  use: {
    ignoreHTTPSErrors: true,
    // The src/shared-v2/ page picks its UI language from the browser when the
    // setting is Auto (docs/i18n-component/). The equivalence specs compare
    // English text with the legacy page, so the browser is pinned to English;
    // i18n.spec.ts opens its own contexts with other locales.
    locale: 'en-US',
  },
  webServer: [
    {
      command: `node tools/mock-sunapi-server/server.js ${MOCK_SUNAPI_PORT}`,
      cwd: repoRoot,
      port: MOCK_SUNAPI_PORT,
      reuseExistingServer: true,
    },
    {
      command: `node tools/equivalence-test-server/server.js ${path.join(repoRoot, 'dist/legacy-preview')} ${OLD_PORT} ${MOCK_SUNAPI_PORT}`,
      cwd: repoRoot,
      port: OLD_PORT,
      reuseExistingServer: true,
    },
    {
      command: `node tools/equivalence-test-server/server.js ${path.join(repoRoot, 'dist/shared-v2-preview')} ${NEW_PORT} ${MOCK_SUNAPI_PORT}`,
      cwd: repoRoot,
      port: NEW_PORT,
      reuseExistingServer: true,
    },
  ],
});
