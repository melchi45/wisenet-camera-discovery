// Playwright config for the page's test suite (docs/window-ui/TC.md). It
// drives the built page, dist/shared-v2-preview/, so it needs `npm run build`
// first. The suite started as a comparison with the original page, hence its
// name; since ROADMAP M1 step 2 every test has fixed expectations.
import { defineConfig } from '@playwright/test';
import path from 'path';

export const MOCK_SUNAPI_PORT = 9301;
export const NEW_PORT = 9102;
export const MOCK_SUNAPI_URL = `http://127.0.0.1:${MOCK_SUNAPI_PORT}`;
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
    // setting is Auto (docs/i18n-component/). The specs expect English text, so
    // the browser is pinned to English;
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
      command: `node tools/equivalence-test-server/server.js ${path.join(repoRoot, 'dist/shared-v2-preview')} ${NEW_PORT} ${MOCK_SUNAPI_PORT}`,
      cwd: repoRoot,
      port: NEW_PORT,
      reuseExistingServer: true,
    },
  ],
});
