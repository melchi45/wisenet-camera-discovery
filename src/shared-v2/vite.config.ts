import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Bundles window.ts + modules/ + vis-network into one classic (non-module)
// script. Vite only strips types; `tsc -p tsconfig.window.json` checks them.
//
// @melchi45/rtsp-over-websocket stays a separate <script type="module"> tag,
// not bundled here: re-bundling its prebuilt ESM output risks Vite re-inlining
// its Worker-referenced vendor files (ffmpeg.js/.wasm etc.) as base64 data:
// URLs, which the extension's `script-src 'self' 'wasm-unsafe-eval'` CSP
// (manifest.json) rejects. See that package's own src/player/vite.config.ts.
//
// `npm run build:shared-v2:dev` (scripts/build.js's buildWebPage({ dev:
// true })) passes `--mode development` through to this `vite build`, which
// this config reads to skip minification for fully readable output — see
// src/player/vite.config.ts in the rtsp-over-websocket package for the same
// pattern. Sourcemaps are unconditional (both `build:shared-v2` and
// `build:shared-v2:dev`): a minified bundle with a sourcemap is already
// enough for the browser debugger to step through the original module.ts
// files instead of the bundled window.js.
//
// WISENET_STATIC_DEMO=1 (set only by .github/workflows/pages.yml) compiles
// modules/staticDemo.ts's banner in; every other build gets `false`.
export default defineConfig(({ mode }) => ({
  define: {
    __WISENET_STATIC_DEMO__: JSON.stringify(process.env.WISENET_STATIC_DEMO === '1'),
  },
  build: {
    outDir: resolve(__dirname, '../../build/shared-v2'),
    emptyOutDir: false,
    sourcemap: true,
    minify: mode !== 'development',
    rollupOptions: {
      input: resolve(__dirname, 'window.ts'),
      output: {
        format: 'iife',
        entryFileNames: 'window.js',
      },
    },
  },
}));
