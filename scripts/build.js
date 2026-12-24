#!/usr/bin/env node
// Builds this repo's two independent distributables from src/:
//   dist/chrome-extension/  — a self-contained "Load unpacked" folder
//   dist/nodejs/            — the standalone wisenet-udp-discovery package
//
// Two `tsc` invocations (tsconfig.extension.json / tsconfig.node.json)
// compile the TypeScript; this script then copies the compiled output
// plus untouched static/config files into each dist/ tree. No bundler —
// files still load as separate <script> tags / separate Node modules,
// same as before this repo had a build step at all.
//
// src/sunapi/ is compiled once (as part of the Node build) but copied
// into BOTH dist/chrome-extension/sunapi/ and dist/nodejs/sunapi/ — each
// dist/ output must be independently self-contained (one gets zipped/
// loaded unpacked, the other gets npm-published), so neither can point
// outside itself at a shared sunapi/. See src/sunapi/README.md.

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Canonical on-disk casing (`fs.realpathSync.native`), not `__dirname` as
// launched. Real bug, found while debugging a src/shared-v2/ freeze: on
// Windows, a build started from a lowercase-drive cwd (`e:\...` -- Git Bash,
// and VS Code's integrated terminal by default) made Vite/Rollup bundle
// every src/shared-v2/ module TWICE (once per drive-letter casing it
// resolved the same file under), so module-level singletons -- `state`,
// textarea-search's controller map -- silently split in two. E.g. log panel
// sticky-scroll never paused (helpers.ts queried an empty controller map),
// and a TID-A801's ONVIF metadata stream froze the page. Every child process
// below runs with `cwd: ROOT`, so canonicalizing it here fixes all of them.
// Verify with: the built window.js.map's `sources` has no duplicate entries.
const ROOT = fs.realpathSync.native(path.join(__dirname, '..'));
const DIST_EXT = path.join(ROOT, 'dist', 'chrome-extension');
const DIST_NODE = path.join(ROOT, 'dist', 'nodejs');
const BUILD_NODE = path.join(ROOT, 'build', 'node');
const BUILD_SHARED = path.join(ROOT, 'build', 'shared');
// Untouched src/shared/ page, kept for tests/window-ui-equivalence/'s "old"
// side only. buildSharedV2() overwrites dist/nodejs/examples/public/ (and
// dist/chrome-extension/) with the src/shared-v2/ page, so after a plain
// `npm run build` neither shipped dir still holds the legacy page and the
// suite would compare src/shared-v2/ against itself. Not shipped anywhere.
const DIST_LEGACY = path.join(ROOT, 'dist', 'legacy-preview');

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    stdio: 'inherit',
    cwd: ROOT,
    shell: process.platform === 'win32',
  });
}

// Under WSL, this repo lives on a DrvFs mount (/mnt/<drive>/...), where
// real-time antivirus (e.g. Windows Defender) transiently locks files as
// they're written/deleted — surfacing to Linux as ENOENT/EACCES/ENOTEMPTY/
// "Permission denied" on operations that are actually fine a moment later.
// Trees with many small files (external-lib/font-awesome's few hundred
// icon pages) hit this reliably. Retrying with backoff rides it out;
// there's no way to avoid the race up front, since the lock is held by a
// process outside our control.
function retryOnTransientFsError(fn, description) {
  const maxAttempts = 8;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fn();
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.warn(`  (retrying after transient error: ${description}, attempt ${attempt}/${maxAttempts})`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200 * attempt);
    }
  }
}

function rmrf(target) {
  if (!fs.existsSync(target)) return;
  // Shelling out to the native `rm -rf` (rather than fs.rmSync) sidesteps
  // Node's own DrvFs handling issues; the retry wrapper above handles the
  // rest (see its comment).
  retryOnTransientFsError(
    () => execFileSync('rm', ['-rf', target]),
    path.relative(ROOT, target)
  );
}

/** Copies a single file, creating its destination directory first. */
function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  retryOnTransientFsError(
    () => fs.copyFileSync(src, dest),
    path.relative(ROOT, src)
  );
}

/**
 * Copies manifest.json into the extension dist, overwriting its
 * `externally_connectable.ids` with the player-extension allowlist from
 * src/shared/scripts/player-extension-ids.json — the SAME single source of
 * truth socket.js's `playerExtensionIds` (and background.js's
 * onMessageExternal sender check) are built from, so the manifest's platform-
 * layer "who may connect" list can never silently drift from the code's own
 * sender allowlist. The committed src manifest.json carries the same ids for
 * readability/direct `load unpacked` of src; this just guarantees the shipped
 * dist copy matches the JSON regardless. Throws on a malformed JSON file
 * rather than shipping an empty/`["*"]` list by accident.
 */
function copyManifestWithPlayerIds(src, dest) {
  const idsPath = path.join(ROOT, 'src', 'shared', 'scripts', 'player-extension-ids.json');
  const parsed = JSON.parse(fs.readFileSync(idsPath, 'utf8'));
  const ids = parsed.player_extension_ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && id.length > 0)) {
    throw new Error(`copyManifestWithPlayerIds: ${path.relative(ROOT, idsPath)} must have a non-empty "player_extension_ids" array of strings — got ${JSON.stringify(parsed)}`);
  }
  const manifest = JSON.parse(fs.readFileSync(src, 'utf8'));
  if (!manifest.externally_connectable || typeof manifest.externally_connectable !== 'object') {
    throw new Error(`copyManifestWithPlayerIds: ${path.relative(ROOT, src)} has no externally_connectable object to populate`);
  }
  manifest.externally_connectable.ids = ids;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  retryOnTransientFsError(
    () => fs.writeFileSync(dest, JSON.stringify(manifest, null, 2) + '\n'),
    path.relative(ROOT, src)
  );
}

/** Copies a directory tree; no-ops (with a warning) if src doesn't exist. */
function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    console.warn(`  (skipping missing directory: ${path.relative(ROOT, src)})`);
    return;
  }
  // Shelling out to `cp -r` (rather than fs.cpSync) for the same reason as
  // rmrf above. Copies `src/.` (contents, not the dir itself) into a
  // pre-created `dest`, so a retry after a partial failure merges back in
  // rather than nesting src's copy one level deeper inside dest. mkdir is
  // *inside* the retry, not just the cp — mkdirSync runs in this process,
  // cp runs as a separate child process, and on DrvFs a dir the former
  // just created isn't reliably visible yet to the latter.
  retryOnTransientFsError(
    () => {
      fs.mkdirSync(dest, { recursive: true });
      // NOT path.join(src, '.') — path.join normalizes away a trailing
      // "/." segment, silently turning this back into `cp -r src dest`
      // (which nests src *inside* dest instead of merging its contents
      // into dest). Plain string concatenation preserves the "/.".
      execFileSync('cp', ['-r', `${src}/.`, dest]);
    },
    path.relative(ROOT, src)
  );
}

// tsc copies require('...sunapi/...') strings into compiled output
// unchanged — it doesn't rewrite module specifiers, so whatever relative
// depth was correct in src/ (where sunapi/ sits one level up from
// src/nodejs/ and two levels up from src/chrome-extension/native-host/)
// gets baked verbatim into the .js. But each dist/ output nests its own
// copy of compiled sunapi/ *inside* itself (see this file's top comment),
// one directory level shallower than src/'s layout — so the baked-in
// require() path is wrong by exactly one `../` once copied into dist/.
// Fixed up here rather than restructuring src/ (sunapi/ needs to stay a
// plain top-level sibling there, shared by both dist targets — see
// sunapi/README.md) or dist/ (each output's sunapi/ needs to stay nested
// for npm-publish/"Load unpacked" self-containment).
function fixSunapiRequirePaths(filePath, fromPrefix, toPrefix) {
  const original = fs.readFileSync(filePath, 'utf8');
  const fixed = original.split(`require('${fromPrefix}`).join(`require('${toPrefix}`);
  if (fixed === original) {
    throw new Error(`fixSunapiRequirePaths: no '${fromPrefix}' require found in ${filePath} — did the source module's require path change?`);
  }
  fs.writeFileSync(filePath, fixed);
}


// src/shared/ (window.html/window.ts/socket.ts/css/legacy-globals-bridge.js)
// plus its vis.css and rtsp-over-websocket vendor dependencies — copied
// identically into both dist/chrome-extension/ and
// dist/nodejs/examples/public/ (see the buildExtension/buildNode sections
// below), since window.ts's chrome.* call sites are runtime-feature-
// detected rather than built differently per target. destDir is either
// DIST_EXT or DIST_NODE's examples/public/.
function copySharedWebAssets(destDir) {
  copyFile(
    path.join(ROOT, 'src', 'shared', 'window.html'),
    path.join(destDir, 'window.html')
  );
  // Vite's bundled output (window.ts + vis/moment/moment-timezone) and the
  // separately-compiled socket.ts (classic global script — see
  // tsconfig.socket.json) — both built once above, copied to every
  // consumer.
  copyFile(
    path.join(BUILD_SHARED, 'window.js'),
    path.join(destDir, 'window.js')
  );
  copyFile(
    path.join(BUILD_SHARED, 'scripts', 'socket.js'),
    path.join(destDir, 'scripts', 'socket.js')
  );
  // Hand-written plain ES module (not part of the tsc compile — see its own
  // top comment), copied as-is.
  copyFile(
    path.join(ROOT, 'src', 'shared', 'scripts', 'legacy-globals-bridge.js'),
    path.join(destDir, 'scripts', 'legacy-globals-bridge.js')
  );
  copyDir(path.join(ROOT, 'src', 'shared', 'css'), path.join(destDir, 'css'));
  // src/component/ lives outside src/shared/ (reusable UI components, not
  // shared-page-specific) so it isn't picked up by the copyDir above --
  // see docs/switch-component/ / docs/disclosure-component/.
  copyFile(
    path.join(ROOT, 'src', 'component', 'switch', 'switch.css'),
    path.join(destDir, 'css', 'switch.css')
  );
  copyFile(
    path.join(ROOT, 'src', 'component', 'disclosure', 'disclosure.css'),
    path.join(destDir, 'css', 'disclosure.css')
  );
  // vis.js and moment/moment-timezone are bundled directly into window.js
  // by Vite — only vis.css (kept as a separate <link>, not worth pulling
  // into the JS bundle) still needs copying from node_modules/.
  copyFile(
    path.join(ROOT, 'node_modules', 'vis', 'dist', 'vis.css'),
    path.join(destDir, 'external-lib', 'vis', 'vis.css')
  );
  // vis.css's background-image: url("img/...") rules resolve relative to
  // itself, so img/ has to sit alongside it in dist/ too.
  copyDir(
    path.join(ROOT, 'node_modules', 'vis', 'dist', 'img'),
    path.join(destDir, 'external-lib', 'vis', 'img')
  );
  // @melchi45/rtsp-over-websocket is a real npm package (see package.json) —
  // pulled straight from node_modules/ and kept as a separate <script
  // type="module"> tag, not bundled by Vite (see vite.config.ts's own
  // comment for why).
  copyFile(
    path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'rtsp-over-websocket.esm.js'),
    path.join(destDir, 'external-lib', 'rtsp-over-websocket', 'rtsp-over-websocket.esm.js')
  );
  // Sibling sourcemap -- the bundle's own trailing `//# sourceMappingURL=`
  // comment points at this filename, so without it the browser devtools show
  // "Source map failed to load" and step through the minified bundle instead
  // of the original src/player/**/*.ts. Guarded (not a plain copyFile()) for
  // the same reason as buildSharedV2()'s copy of this same file below: older
  // installed @melchi45/rtsp-over-websocket versions may not emit it.
  const rtspEsmMapForSharedAssets = path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'rtsp-over-websocket.esm.js.map');
  if (fs.existsSync(rtspEsmMapForSharedAssets)) {
    copyFile(rtspEsmMapForSharedAssets, path.join(destDir, 'external-lib', 'rtsp-over-websocket', 'rtsp-over-websocket.esm.js.map'));
  }
  copyDir(
    path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'assets'),
    path.join(destDir, 'external-lib', 'rtsp-over-websocket', 'assets')
  );
  // The decoder/transcoder/zip Worker chunks under assets/ load these via
  // `new URL('../xxx', import.meta.url)` — i.e. relative to their own
  // assets/ directory, one level up — so they need to sit right next to
  // assets/ here, not inside it. (As of rtsp-over-websocket 1.0.4: moved out
  // of assets/'s base64-inlined-into-the-chunk form, which broke under this
  // extension's CSP — see that package's MEMORY.md for the full story.)
  //
  // This list is a hardcoded snapshot, not derived from the package — it
  // silently went stale once already (`ffmpegAAC.decoder.js` shipped in the
  // package but was missing here, surfacing as a runtime
  // net::ERR_FILE_NOT_FOUND only once something actually exercised the AAC
  // decode path — see MEMORY.md). After bumping
  // @melchi45/rtsp-over-websocket, diff this list against `ls
  // node_modules/@melchi45/rtsp-over-websocket/dist/player/` (excluding
  // `assets/`, the two `.esm.js`/`.global.js`/`-react.esm.js` bundles
  // already handled above, and anything not actually referenced by a
  // `new URL(...)` in this shape) rather than assuming it's still complete.
  for (const vendorFile of ['ffmpeg.js', 'ffmpeg.wasm', 'ffmpegAAC.decoder.js', 'ffmpegAAC.transcoder.js', 'ffmpegAAC.transcoder.wasm', 'minizip-asm.js']) {
    copyFile(
      path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', vendorFile),
      path.join(destDir, 'external-lib', 'rtsp-over-websocket', vendorFile)
    );
  }
}

// docs/window-ui/ — a from-scratch, independently-tested reimplementation
// of src/shared/, originally built alongside it purely to prove
// docs/window-ui/SRS.md's completeness via Playwright equivalence tests
// (see docs/window-ui/PRD.md's Success Criteria). Still its own build
// target ('shared-v2', not part of 'all'/'extension'/'node') so a problem
// in this code never affects the *compile* step for the real product, but
// per explicit user instruction it now ALSO overwrites the real product's
// window.html/window.js/socket.js (and adds calendar.css) at the bottom of
// this function — see the loop after "Build complete:" below and
// docs/window-ui/MRD.md's History for the "parallel, not in-place" call
// being reversed. Run `npm run build` (or `build:extension`/`build:node`)
// FIRST so DIST_EXT/DIST_NODE's non-shared-web files (manifest.json,
// native-host/, sunapi/, icons/) exist to overwrite onto.
// Mirrors copySharedWebAssets() above exactly, source directory swapped.
//
// `dev` (npm run build:shared-v2:dev, argv 'shared-v2:dev' below) passes
// `--mode development` through to the `vite build` call, which
// src/shared-v2/vite.config.ts reads to skip minification for a fully
// readable window.js — sourcemaps themselves are unconditional (the config
// always sets `sourcemap: true`), so the plain `build:shared-v2` build is
// already enough for the browser debugger to step through the original
// src/shared-v2/modules/*.ts files instead of the bundled window.js. See
// docs/window-ui/DESIGN.md's "Build wiring" section.
function buildSharedV2({ dev = false } = {}) {
  const BUILD_SHARED_V2 = path.join(ROOT, 'build', 'shared-v2');
  const DIST_SHARED_V2 = path.join(ROOT, 'dist', 'shared-v2-preview');

  console.log('Cleaning previous dist/shared-v2-preview/ output...');
  rmrf(DIST_SHARED_V2);

  console.log('Type-checking shared-v2 window.ts...');
  run('npx', ['tsc', '-p', path.join('src', 'shared-v2', 'tsconfig.window.json')]);
  console.log('Bundling shared-v2 window.ts with Vite...');
  run('npx', ['vite', 'build', '--config', path.join('src', 'shared-v2', 'vite.config.ts'),
    ...(dev ? ['--mode', 'development'] : [])]);

  console.log('Compiling shared socket.ts (reused unmodified from src/shared/)...');
  run('npx', ['tsc', '-p', path.join('src', 'shared', 'tsconfig.socket.json'), '--outDir', BUILD_SHARED_V2]);
  run('node', [path.join('scripts', 'substitute-player-extension-ids.js'), path.join(BUILD_SHARED_V2, 'scripts', 'socket.js')]);

  console.log('Assembling dist/shared-v2-preview/...');
  copyFile(
    path.join(ROOT, 'src', 'shared-v2', 'window.html'),
    path.join(DIST_SHARED_V2, 'window.html')
  );
  copyFile(
    path.join(BUILD_SHARED_V2, 'window.js'),
    path.join(DIST_SHARED_V2, 'window.js')
  );
  // vite.config.ts's `sourcemap: true` -- see this function's doc comment above.
  copyFile(
    path.join(BUILD_SHARED_V2, 'window.js.map'),
    path.join(DIST_SHARED_V2, 'window.js.map')
  );
  copyFile(
    path.join(BUILD_SHARED_V2, 'scripts', 'socket.js'),
    path.join(DIST_SHARED_V2, 'scripts', 'socket.js')
  );
  copyFile(
    path.join(ROOT, 'src', 'shared', 'scripts', 'legacy-globals-bridge.js'),
    path.join(DIST_SHARED_V2, 'scripts', 'legacy-globals-bridge.js')
  );
  // Reused unmodified, same CSS as src/shared/ -- see docs/window-ui/PRD.md's
  // Non-Goals (not a visual redesign).
  copyDir(path.join(ROOT, 'src', 'shared', 'css'), path.join(DIST_SHARED_V2, 'css'));
  copyFile(
    path.join(ROOT, 'src', 'component', 'switch', 'switch.css'),
    path.join(DIST_SHARED_V2, 'css', 'switch.css')
  );
  copyFile(
    path.join(ROOT, 'src', 'component', 'disclosure', 'disclosure.css'),
    path.join(DIST_SHARED_V2, 'css', 'disclosure.css')
  );
  // src/shared-v2/-only (docs/textarea-search-component/) -- not copied by
  // copySharedWebAssets() above, since src/shared/ never references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'textarea-search', 'textarea-search.css'),
    path.join(DIST_SHARED_V2, 'css', 'textarea-search.css')
  );
  // src/shared-v2/-only (docs/log-archive-component/) -- not copied by
  // copySharedWebAssets() above, since src/shared/ never references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'log-archive', 'log-archive.css'),
    path.join(DIST_SHARED_V2, 'css', 'log-archive.css')
  );
  // src/shared-v2/-only (docs/settings-dashboard-component/) -- not copied
  // by copySharedWebAssets() above, since src/shared/ never references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'settings-dashboard', 'settings-dashboard.css'),
    path.join(DIST_SHARED_V2, 'css', 'settings-dashboard.css')
  );
  // src/shared-v2/-only (FR-12.9 ONVIF event popups, docs/toast-component/)
  // -- not copied by copySharedWebAssets() above, since src/shared/ never
  // references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'toast', 'toast.css'),
    path.join(DIST_SHARED_V2, 'css', 'toast.css')
  );
  // src/shared-v2/-only (FR-4.12 Control panel layout, docs/window-ui/DESIGN.md)
  // -- not copied by copySharedWebAssets() above, since src/shared/ never
  // references it.
  copyFile(
    path.join(ROOT, 'src', 'shared-v2', 'css', 'control-panel.css'),
    path.join(DIST_SHARED_V2, 'css', 'control-panel.css')
  );
  // src/shared-v2/-only (FR-6.15 "waiting for video" loader).
  copyFile(
    path.join(ROOT, 'src', 'shared-v2', 'css', 'stream-loader.css'),
    path.join(DIST_SHARED_V2, 'css', 'stream-loader.css')
  );
  // src/shared-v2/-only (FR-7.9 Playback UI: transport group, readout, calendar legend).
  copyFile(
    path.join(ROOT, 'src', 'shared-v2', 'css', 'playback-ui.css'),
    path.join(DIST_SHARED_V2, 'css', 'playback-ui.css')
  );
  // src/shared-v2/-only (FR-2.6 dynamic split layout, docs/window-ui/DESIGN.md) --
  // overrides window.css's static #container/#left_panel/#right_panel/#drag
  // rules (desktop split + <=768px breakpoint alike) for shared-v2 only; not
  // copied by copySharedWebAssets() above, since src/shared/ never
  // references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'split-layout', 'split-layout.css'),
    path.join(DIST_SHARED_V2, 'css', 'split-layout.css')
  );
  // src/shared-v2/-only (FR-7.8, docs/calendar-component/) -- not copied by
  // copySharedWebAssets() above, since src/shared/ never references it.
  copyFile(
    path.join(ROOT, 'src', 'component', 'calendar', 'calendar.css'),
    path.join(DIST_SHARED_V2, 'css', 'calendar.css')
  );
  // src/shared-v2/-only (FR-7.6 v1.16, docs/event-timeline-component/) --
  // replaces src/shared/css/timeline.css (still copied above by the
  // copyDir() call, but no longer referenced by src/shared-v2/window.html)
  // for src/shared-v2/'s own custom event-timeline widget.
  copyFile(
    path.join(ROOT, 'src', 'component', 'event-timeline', 'event-timeline.css'),
    path.join(DIST_SHARED_V2, 'css', 'event-timeline.css')
  );
  // node_modules/vis is still needed here -- src/shared-v2/'s Star Topology
  // view (renderDiscoveryTopology(), docs/star-topology/) uses vis.Network,
  // a separate part of the same vendored package; only the Playback
  // timeline (vis.Timeline) was replaced by the component above.
  copyFile(
    path.join(ROOT, 'node_modules', 'vis', 'dist', 'vis.css'),
    path.join(DIST_SHARED_V2, 'external-lib', 'vis', 'vis.css')
  );
  copyDir(
    path.join(ROOT, 'node_modules', 'vis', 'dist', 'img'),
    path.join(DIST_SHARED_V2, 'external-lib', 'vis', 'img')
  );
  copyFile(
    path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'rtsp-over-websocket.esm.js'),
    path.join(DIST_SHARED_V2, 'external-lib', 'rtsp-over-websocket', 'rtsp-over-websocket.esm.js')
  );
  // Sibling sourcemap -- present as of rtsp-over-websocket's own
  // `sourcemap: true` build config (see that repo's MEMORY.md), absent on
  // older installed versions that predate it; guarded rather than a plain
  // copyFile() so this doesn't break the build against an older
  // node_modules/@melchi45/rtsp-over-websocket. The Worker-chunk sourcemaps
  // under assets/ are already covered by the copyDir() below (whole
  // directory, whatever it contains).
  const rtspEsmMap = path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'rtsp-over-websocket.esm.js.map');
  if (fs.existsSync(rtspEsmMap)) {
    copyFile(rtspEsmMap, path.join(DIST_SHARED_V2, 'external-lib', 'rtsp-over-websocket', 'rtsp-over-websocket.esm.js.map'));
  }
  copyDir(
    path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', 'assets'),
    path.join(DIST_SHARED_V2, 'external-lib', 'rtsp-over-websocket', 'assets')
  );
  for (const vendorFile of ['ffmpeg.js', 'ffmpeg.wasm', 'ffmpegAAC.decoder.js', 'ffmpegAAC.transcoder.js', 'ffmpegAAC.transcoder.wasm', 'minizip-asm.js']) {
    copyFile(
      path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player', vendorFile),
      path.join(DIST_SHARED_V2, 'external-lib', 'rtsp-over-websocket', vendorFile)
    );
  }
  // window.html's favicon <link>s (src/shared-v2/-only) reuse the extension's
  // own manifest icons rather than a separate asset -- see window.html's own
  // comment. src/shared/window.html has no favicon and never references
  // icons/, so this copy is new here, not mirrored from copySharedWebAssets().
  copyDir(path.join(ROOT, 'src', 'chrome-extension', 'icons'), path.join(DIST_SHARED_V2, 'icons'));

  console.log('Build complete:');
  console.log(`  ${path.relative(ROOT, DIST_SHARED_V2)}/`);

  // Per explicit user instruction: if dist/chrome-extension/ and/or
  // dist/nodejs/examples/public/ already exist (i.e. `npm run build` ran
  // first), overwrite their window.html/window.js/window.js.map/scripts/
  // socket.js/css/calendar.css/css/event-timeline.css/css/split-layout.css/
  // css/textarea-search.css with this shared-v2 build too -- so the actual
  // shipped Chrome extension and nodejs example server both get FR-7.8's
  // Calendar-driven Playback UI, FR-7.6 v1.16's custom event-timeline
  // widget, FR-2.6's dynamic split layout, and the sticky-scroll/search bar
  // under each log panel (docs/textarea-search-component/), not just
  // dist/shared-v2-preview/. Every OTHER file the real
  // build produced (manifest.json, native-host/, sunapi/, icons/,
  // css/window.css, css/switch.css, css/disclosure.css, css/timeline.css,
  // external-lib/) is untouched -- those are identical between src/shared/
  // and src/shared-v2/ already (PRD.md's Non-Goals: not a visual redesign)
  // or, for css/timeline.css specifically, simply unreferenced by
  // src/shared-v2/window.html now (harmless leftover, still needed by
  // src/shared/'s own untouched page) -- so nothing needs re-copying there.
  // Silently skipped (not an error) if a target dir doesn't exist yet, so
  // `npm run build:shared-v2` alone (no prior `npm run build`) still just
  // produces dist/shared-v2-preview/ as before.
  for (const realTargetDir of [DIST_EXT, path.join(DIST_NODE, 'examples', 'public')]) {
    if (!fs.existsSync(realTargetDir)) {
      continue;
    }
    console.log(`Overwriting ${path.relative(ROOT, realTargetDir)}/ with the shared-v2 build...`);
    copyFile(path.join(DIST_SHARED_V2, 'window.html'), path.join(realTargetDir, 'window.html'));
    copyFile(path.join(DIST_SHARED_V2, 'window.js'), path.join(realTargetDir, 'window.js'));
    copyFile(path.join(DIST_SHARED_V2, 'window.js.map'), path.join(realTargetDir, 'window.js.map'));
    copyFile(path.join(DIST_SHARED_V2, 'scripts', 'socket.js'), path.join(realTargetDir, 'scripts', 'socket.js'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'calendar.css'), path.join(realTargetDir, 'css', 'calendar.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'event-timeline.css'), path.join(realTargetDir, 'css', 'event-timeline.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'split-layout.css'), path.join(realTargetDir, 'css', 'split-layout.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'textarea-search.css'), path.join(realTargetDir, 'css', 'textarea-search.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'log-archive.css'), path.join(realTargetDir, 'css', 'log-archive.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'settings-dashboard.css'), path.join(realTargetDir, 'css', 'settings-dashboard.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'toast.css'), path.join(realTargetDir, 'css', 'toast.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'control-panel.css'), path.join(realTargetDir, 'css', 'control-panel.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'stream-loader.css'), path.join(realTargetDir, 'css', 'stream-loader.css'));
    copyFile(path.join(DIST_SHARED_V2, 'css', 'playback-ui.css'), path.join(realTargetDir, 'css', 'playback-ui.css'));
    // window.html's new favicon <link>s -- a no-op re-copy for DIST_EXT
    // (already has icons/ from the extension-only copy below), but the only
    // place dist/nodejs/examples/public/icons/ ever gets created, since that
    // target never gets manifest.json/icons/ otherwise.
    copyDir(path.join(DIST_SHARED_V2, 'icons'), path.join(realTargetDir, 'icons'));
  }
}

if (process.argv[2] === 'shared-v2') {
  buildSharedV2();
  process.exit(0);
}
if (process.argv[2] === 'shared-v2:dev') {
  buildSharedV2({ dev: true });
  process.exit(0);
}

// `node scripts/build.js` (no args) builds both dist/ outputs, same as
// always. `node scripts/build.js extension` / `node scripts/build.js node`
// build just one side — used by `npm run start:server`, which still skips
// the chrome-extension-only pieces (manifest.json, icons/, native-host/),
// but both targets now need src/shared/'s compile (window.html/window.ts/
// socket.ts and their vis/moment/rtsp-over-websocket assets), since the
// Node example server's page is the same shared build as the extension's.
const target = process.argv[2] || 'all';
if (!['all', 'extension', 'node'].includes(target)) {
  throw new Error(`unknown build target '${target}' (expected 'all', 'extension', or 'node')`);
}
const buildExtension = target === 'all' || target === 'extension';
const buildNode = target === 'all' || target === 'node';
const buildShared = buildExtension || buildNode;

console.log('Cleaning previous build output...');
if (buildExtension) rmrf(DIST_EXT);
if (buildNode) rmrf(DIST_NODE);
if (buildShared) rmrf(DIST_LEGACY);
rmrf(path.join(ROOT, 'build'));

if (buildExtension) {
  console.log('Compiling chrome-extension TypeScript...');
  run('npx', ['tsc', '-p', 'tsconfig.extension.json']);
}

if (buildShared) {
  console.log('Compiling shared socket.ts...');
  run('npx', ['tsc', '-p', path.join('src', 'shared', 'tsconfig.socket.json')]);
  run('node', [path.join('scripts', 'substitute-player-extension-ids.js'), path.join(BUILD_SHARED, 'scripts', 'socket.js')]);
  // window.ts is excluded from tsconfig.extension.json's `include` (it's
  // bundled by Vite below, which doesn't type-check) — checked separately.
  console.log('Type-checking shared window.ts...');
  run('npx', ['tsc', '-p', path.join('src', 'shared', 'tsconfig.window.json')]);
  console.log('Bundling window.ts (+ vis/moment/moment-timezone) with Vite...');
  run('npx', ['vite', 'build', '--config', path.join('src', 'shared', 'vite.config.ts')]);
}

console.log('Compiling Node.js TypeScript (sunapi/, nodejs/, native-host)...');
run('npx', ['tsc', '-p', 'tsconfig.node.json']);

if (buildExtension) {
console.log('Assembling dist/chrome-extension/...');
copyManifestWithPlayerIds(
  path.join(ROOT, 'src', 'chrome-extension', 'manifest.json'),
  path.join(DIST_EXT, 'manifest.json')
);
copySharedWebAssets(DIST_EXT);

// native-host: compiled wisenet-udp-host.js + the untouched non-TS files
// that ship alongside it (install scripts, .bat launcher, template, docs).
copyFile(
  path.join(BUILD_NODE, 'chrome-extension', 'native-host', 'wisenet-udp-host.js'),
  path.join(DIST_EXT, 'native-host', 'wisenet-udp-host.js')
);
// src/chrome-extension/native-host/ -> src/sunapi/ is '../../sunapi/';
// dist/chrome-extension/native-host/ -> dist/chrome-extension/sunapi/ is
// one level shallower, '../sunapi/' — see fixSunapiRequirePaths above.
fixSunapiRequirePaths(
  path.join(DIST_EXT, 'native-host', 'wisenet-udp-host.js'),
  '../../sunapi/',
  '../sunapi/'
);
for (const file of [
  'wisenet-udp-host.bat',
  'install-host.ps1',
  'install-host.sh',
  'uninstall-host.ps1',
  'uninstall-host.sh',
  'com.wisenet.ipinstaller.json.template',
  'README.md',
]) {
  copyFile(
    path.join(ROOT, 'src', 'chrome-extension', 'native-host', file),
    path.join(DIST_EXT, 'native-host', file)
  );
}

// sunapi/ — compiled once above, copied in as a self-contained duplicate.
copyDir(path.join(BUILD_NODE, 'sunapi'), path.join(DIST_EXT, 'sunapi'));

// Manifest icons (manifest.json's "icons"/"default_icon" need these
// regardless). src/shared/window.html doesn't reference icons/, but
// src/shared-v2/window.html's favicon <link>s do -- buildSharedV2() below
// re-copies this same source dir into dist/shared-v2-preview/icons/ and,
// when overwriting the real dist/ outputs, into DIST_EXT/icons/ again
// (harmless re-copy of identical files) and DIST_NODE/examples/public/icons/
// (new — that target never got icons/ before). See window.html's own comment.
copyDir(path.join(ROOT, 'src', 'chrome-extension', 'icons'), path.join(DIST_EXT, 'icons'));
}

if (buildNode) {
console.log('Assembling dist/nodejs/...');
copyDir(path.join(BUILD_NODE, 'nodejs'), DIST_NODE);
// Hand-written public .d.ts files, placed next to the .js they describe.
copyDir(path.join(ROOT, 'src', 'nodejs', 'types'), DIST_NODE);
// src/nodejs/ -> src/sunapi/ is '../sunapi/'; dist/nodejs/ ->
// dist/nodejs/sunapi/ is one level shallower, './sunapi/' — see
// fixSunapiRequirePaths above.
fixSunapiRequirePaths(
  path.join(DIST_NODE, 'udpDiscovery.js'),
  '../sunapi/',
  './sunapi/'
);
copyFile(
  path.join(ROOT, 'src', 'nodejs', 'package.json'),
  path.join(DIST_NODE, 'package.json')
);
copyFile(
  path.join(ROOT, 'src', 'nodejs', 'README.md'),
  path.join(DIST_NODE, 'README.md')
);
// Template only — never a real .env (gitignored, and this whole
// directory is wiped by npm run clean anyway). Lets the documented
// `cd dist/nodejs && cp .env.example .env` workflow work without going
// back up to the repo root — see src/nodejs/README.md's "Example server"
// section and examples/loadEnv.ts.
copyFile(
  path.join(ROOT, '.env.example'),
  path.join(DIST_NODE, '.env.example')
);
// The example server's page is the same src/shared/ build the extension
// uses (see copySharedWebAssets) — window.ts's chrome.* call sites detect
// they're not running inside an extension and fall back to WebSocket/
// fetch() equivalents (see socket.ts's IS_EXTENSION branch).
copySharedWebAssets(path.join(DIST_NODE, 'examples', 'public'));
copyDir(path.join(BUILD_NODE, 'sunapi'), path.join(DIST_NODE, 'sunapi'));
}

if (buildShared) {
  console.log('Assembling dist/legacy-preview/ (src/shared/ page for the equivalence tests)...');
  copySharedWebAssets(DIST_LEGACY);
}

console.log('Build complete:');
if (buildShared) console.log(`  ${path.relative(ROOT, DIST_LEGACY)}/`);
if (buildExtension) console.log(`  ${path.relative(ROOT, DIST_EXT)}/`);
if (buildNode) console.log(`  ${path.relative(ROOT, DIST_NODE)}/`);
