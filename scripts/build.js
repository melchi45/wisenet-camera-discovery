#!/usr/bin/env node
// Builds this repo's two independent distributables from src/:
//   dist/chrome-extension/  — a self-contained "Load unpacked" folder
//   dist/nodejs/            — the standalone wisenet-udp-discovery package
//
// Two `tsc` invocations (tsconfig.extension.json / tsconfig.node.json)
// compile the TypeScript; this script then copies the compiled output
// plus untouched static/config files into each dist/ tree. Two parts are
// bundled: the web page (Vite) and the native host (esbuild).
//
// Each dist/ output must be independently self-contained (one gets zipped/
// loaded unpacked, the other gets npm-published), so neither can point
// outside itself at a shared sunapi/. dist/nodejs/ has its own copy of the
// compiled src/sunapi/; in dist/chrome-extension/ it is inside the native
// host's bundle. See src/sunapi/README.md.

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
const BUILD_WEB = path.join(ROOT, 'build', 'shared-v2');
// The web page (src/shared-v2/ + src/common/) as one self-contained folder:
// what the Playwright suite serves, and what is copied into both outputs.
const DIST_WEB = path.join(ROOT, 'dist', 'shared-v2-preview');

// src/component/<name>/<name>.css files that window.html links.
const COMPONENT_CSS = [
  'calendar', 'disclosure', 'event-timeline', 'log-archive', 'settings-dashboard',
  'split-layout', 'switch', 'textarea-search', 'toast',
];

// Starts a script with the Node.js that runs this one: no `npx` and no shell. On Windows `npx` is a .cmd
// file, which needs a shell, and Node warns about arguments passed to one (DEP0190).
function runNode(script, args) {
  console.log(`> node ${[script, ...args].join(' ')}`);
  execFileSync(process.execPath, [script, ...args], { stdio: 'inherit', cwd: ROOT });
}

const TSC = path.join('node_modules', 'typescript', 'bin', 'tsc');
const VITE = path.join('node_modules', 'vite', 'bin', 'vite.js');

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
 * src/common/scripts/player-extension-ids.json — the SAME single source of
 * truth socket.js's `playerExtensionIds` (and background.js's
 * onMessageExternal sender check) are built from, so the manifest's platform-
 * layer "who may connect" list can never silently drift from the code's own
 * sender allowlist. The committed src manifest.json carries the same ids for
 * readability/direct `load unpacked` of src; this just guarantees the shipped
 * dist copy matches the JSON regardless. Throws on a malformed JSON file
 * rather than shipping an empty/`["*"]` list by accident.
 */
function copyManifestWithPlayerIds(src, dest) {
  const idsPath = path.join(ROOT, 'src', 'common', 'scripts', 'player-extension-ids.json');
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
  // The committed one is a placeholder until a release. The page compares its version with the latest release (SRS FR-12.17).
  manifest.version = require('../package.json').version;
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
// depth was correct in src/ (where sunapi/ sits one level up from src/nodejs/)
// gets baked verbatim into the .js. But dist/nodejs/ nests its own copy of
// compiled sunapi/ *inside* itself, one directory level shallower than src/'s
// layout — so the baked-in require() path is wrong by exactly one `../` once
// copied into dist/. Fixed up here rather than restructuring src/ (sunapi/
// needs to stay a plain top-level sibling there, shared by both dist targets
// — see sunapi/README.md) or dist/ (sunapi/ needs to stay nested for
// npm-publish self-containment).
function fixSunapiRequirePaths(filePath, fromPrefix, toPrefix) {
  const original = fs.readFileSync(filePath, 'utf8');
  const fixed = original.split(`require('${fromPrefix}`).join(`require('${toPrefix}`);
  if (fixed === original) {
    throw new Error(`fixSunapiRequirePaths: no '${fromPrefix}' require found in ${filePath} — did the source module's require path change?`);
  }
  fs.writeFileSync(filePath, fixed);
}

// The native host with src/sunapi/ and the `ws` package inside. The release
// zip has no node_modules, so a host that still needs a package exits at once
// on the user's PC and discovery finds nothing (it did up to v1.3.5).
// tests/native-host/ starts it from outside the repository to check this.
function bundleNativeHost(outfile) {
  const wsLicense = fs.readFileSync(path.join(path.dirname(require.resolve('ws')), 'LICENSE'), 'utf8').trim();
  require('esbuild').buildSync({
    entryPoints: [path.join(BUILD_NODE, 'chrome-extension', 'native-host', 'wisenet-udp-host.js')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    define: { 'process.env.WISENET_HOST_VERSION': JSON.stringify(require('../package.json').version) },
    // Optional native speed-ups of `ws`; it works without them.
    external: ['bufferutil', 'utf-8-validate'],
    footer: { js: `/*\nIncludes the "ws" package:\n\n${wsLicense}\n*/` },
    logLevel: 'warning',
  });
}

// Video analysis (docs/video-analysis/): the worker with ONNX Runtime Web inside,
// its WebAssembly file and the model. Only for the extension, and in its folder:
// an extension may not load code from elsewhere.
const MODEL_SHA256 = 'c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d';
function buildAnalysis(outDir) {
  const modelDir = path.join(ROOT, 'src', 'chrome-extension', 'analysis');
  const model = path.join(modelDir, 'yolox_nano.onnx');
  const sha256 = require('crypto').createHash('sha256').update(fs.readFileSync(model)).digest('hex');
  if (sha256 !== MODEL_SHA256) throw new Error(`${path.relative(ROOT, model)} is not the expected file (SHA-256 ${sha256})`);
  const runtime = path.join(ROOT, 'node_modules', 'onnxruntime-web');
  // One worker for the processor, one for the graphics card, whose runtime is larger.
  for (const [outfile, isGpu, wasm] of [['worker.js', false, 'ort-wasm-simd-threaded.wasm'], ['worker-gpu.js', true, 'ort-wasm-simd-threaded.asyncify.wasm']]) {
    require('esbuild').buildSync({
      entryPoints: [path.join(ROOT, 'src', 'shared-v2', 'modules', 'analysis', 'analysisWorker.ts')],
      outfile: path.join(outDir, outfile),
      bundle: true,
      minify: true,
      format: 'iife',
      target: 'chrome116',
      ...(isGpu ? { alias: { 'onnxruntime-web/wasm': 'onnxruntime-web/webgpu' } } : {}),
      // The runtime asks for its own address, which a classic worker has here.
      define: { 'import.meta.url': 'self.location.href', IS_GPU: String(isGpu) },
      logLevel: 'warning',
    });
    copyFile(path.join(runtime, 'dist', wasm), path.join(outDir, wasm));
  }
  // Compares people (FR-10), on the processor; its model is not in the extension.
  require('esbuild').buildSync({
    entryPoints: [path.join(ROOT, 'src', 'shared-v2', 'modules', 'analysis', 'peopleWorker.ts')],
    outfile: path.join(outDir, 'people.js'),
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'chrome116',
    define: { 'import.meta.url': 'self.location.href' },
    logLevel: 'warning',
  });
  copyDir(modelDir, outDir);
}

// Compiles the web page and assembles it in dist/shared-v2-preview/. One page
// serves both consumers: its chrome.* call sites are feature-detected at
// runtime (socket.ts's IS_EXTENSION), not built differently per target.
//
// `dev` (npm run build:shared-v2:dev) skips minification; sourcemaps are
// always on. See docs/window-ui/DESIGN.md's "Build wiring".
function buildWebPage({ dev = false } = {}) {
  console.log('Cleaning previous dist/shared-v2-preview/ output...');
  rmrf(DIST_WEB);

  // Vite only strips types, so tsc checks them separately.
  console.log('Type-checking window.ts...');
  runNode(TSC, ['-p', path.join('src', 'shared-v2', 'tsconfig.window.json')]);
  console.log('Bundling window.ts with Vite...');
  runNode(VITE, ['build', '--config', path.join('src', 'shared-v2', 'vite.config.ts'),
    ...(dev ? ['--mode', 'development'] : [])]);
  // A classic global script, not part of the bundle -- see tsconfig.socket.json.
  console.log('Compiling socket.ts...');
  runNode(TSC, ['-p', path.join('src', 'common', 'tsconfig.socket.json')]);
  runNode(path.join('scripts', 'substitute-player-extension-ids.js'), [path.join(BUILD_WEB, 'scripts', 'socket.js')]);

  console.log('Assembling dist/shared-v2-preview/...');
  copyFile(path.join(ROOT, 'src', 'shared-v2', 'window.html'), path.join(DIST_WEB, 'window.html'));
  for (const file of ['window.js', 'window.js.map', path.join('scripts', 'socket.js')]) {
    copyFile(path.join(BUILD_WEB, file), path.join(DIST_WEB, file));
  }
  // Hand-written plain ES module (see its own top comment), copied as-is.
  copyFile(
    path.join(ROOT, 'src', 'common', 'scripts', 'legacy-globals-bridge.js'),
    path.join(DIST_WEB, 'scripts', 'legacy-globals-bridge.js')
  );
  copyDir(path.join(ROOT, 'src', 'common', 'css'), path.join(DIST_WEB, 'css'));
  copyDir(path.join(ROOT, 'src', 'shared-v2', 'css'), path.join(DIST_WEB, 'css'));
  for (const name of COMPONENT_CSS) {
    copyFile(
      path.join(ROOT, 'src', 'component', name, `${name}.css`),
      path.join(DIST_WEB, 'css', `${name}.css`)
    );
  }
  // window.html's favicon <link>s reuse the extension's manifest icons.
  copyDir(path.join(ROOT, 'src', 'chrome-extension', 'icons'), path.join(DIST_WEB, 'icons'));

  // @melchi45/rtsp-over-websocket stays a separate <script type="module">,
  // not bundled by Vite (see vite.config.ts's own comment for why).
  const player = path.join(ROOT, 'node_modules', '@melchi45', 'rtsp-over-websocket', 'dist', 'player');
  const playerDest = path.join(DIST_WEB, 'external-lib', 'rtsp-over-websocket');
  copyFile(path.join(player, 'rtsp-over-websocket.esm.js'), path.join(playerDest, 'rtsp-over-websocket.esm.js'));
  // The bundle's `//# sourceMappingURL=` names this file. Older versions of the
  // package may not ship it, hence the check.
  const playerMap = path.join(player, 'rtsp-over-websocket.esm.js.map');
  if (fs.existsSync(playerMap)) {
    copyFile(playerMap, path.join(playerDest, 'rtsp-over-websocket.esm.js.map'));
  }
  copyDir(path.join(player, 'assets'), path.join(playerDest, 'assets'));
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
    copyFile(path.join(player, vendorFile), path.join(playerDest, vendorFile));
  }
}

// `npm run build:shared-v2`: only the page, for iterating on it. Also updates
// the outputs that already exist from an earlier `npm run build`.
if (process.argv[2] === 'shared-v2' || process.argv[2] === 'shared-v2:dev') {
  buildWebPage({ dev: process.argv[2] === 'shared-v2:dev' });
  for (const dir of [DIST_EXT, path.join(DIST_NODE, 'examples', 'public')]) {
    if (fs.existsSync(dir)) copyDir(DIST_WEB, dir);
  }
  process.exit(0);
}

// `node scripts/build.js` (no args) builds both dist/ outputs;
// `node scripts/build.js extension` / `node scripts/build.js node` build one
// side. Both need the web page: the Node example server serves the same one.
const target = process.argv[2] || 'all';
if (!['all', 'extension', 'node'].includes(target)) {
  throw new Error(`unknown build target '${target}' (expected 'all', 'extension', or 'node')`);
}
const buildExtension = target === 'all' || target === 'extension';
const buildNode = target === 'all' || target === 'node';

console.log('Cleaning previous build output...');
if (buildExtension) rmrf(DIST_EXT);
if (buildNode) rmrf(DIST_NODE);
rmrf(path.join(ROOT, 'build'));

if (buildExtension) {
  console.log('Compiling chrome-extension TypeScript...');
  runNode(TSC, ['-p', 'tsconfig.extension.json']);
}

buildWebPage();

console.log('Compiling Node.js TypeScript (sunapi/, nodejs/, native-host)...');
runNode(TSC, ['-p', 'tsconfig.node.json']);

if (buildExtension) {
console.log('Assembling dist/chrome-extension/...');
copyManifestWithPlayerIds(
  path.join(ROOT, 'src', 'chrome-extension', 'manifest.json'),
  path.join(DIST_EXT, 'manifest.json')
);
copyDir(DIST_WEB, DIST_EXT);
copyDir(path.join(ROOT, 'src', 'chrome-extension', '_locales'), path.join(DIST_EXT, '_locales'));
buildAnalysis(path.join(DIST_EXT, 'analysis'));

// native-host: the bundled host + the untouched non-TS files that ship
// alongside it (install scripts, .bat launcher, template, docs).
bundleNativeHost(path.join(DIST_EXT, 'native-host', 'wisenet-udp-host.js'));
for (const file of [
  'wisenet-udp-host.bat',
  'install-host.cmd',
  'install-host.ps1',
  'install-host.sh',
  'uninstall-host.cmd',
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
copyDir(DIST_WEB, path.join(DIST_NODE, 'examples', 'public'));
copyDir(path.join(BUILD_NODE, 'sunapi'), path.join(DIST_NODE, 'sunapi'));
}

console.log('Build complete:');
if (buildExtension) console.log(`  ${path.relative(ROOT, DIST_EXT)}/`);
if (buildNode) console.log(`  ${path.relative(ROOT, DIST_NODE)}/`);
