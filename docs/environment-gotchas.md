# Environment gotchas

Problems of the machine or the network that look like bugs of this repository. Moved from
[`CLAUDE.md`](../CLAUDE.md), which keeps one line for each.

## Files locked on `/mnt/<drive>` (WSL)

**WSL/DrvFs file locking**: if this repo lives on a `/mnt/<drive>/...` mount, real-time
antivirus (e.g. Windows Defender) transiently locks files as they're written/deleted,
surfacing as `ENOENT`/`EACCES`/`ENOTEMPTY` on operations that are actually fine a moment
later. `scripts/build.js`'s `retryOnTransientFsError` rides this out with backoff — if you
see one of these errors from a *different* script, the same retry pattern is the fix, not a
real bug.
If `retryOnTransientFsError` exhausts all its retries (`rm -rf dist/chrome-extension` failing
with `EBUSY`/`ENOTEMPTY`/"Permission denied" on `native-host/` specifically, repeatedly, not
just once), that's *not* the transient antivirus case above — it means something on the Windows
side is actively holding that folder open, almost always Edge/Chrome still running with the
extension loaded (a spawned native-host `node.exe` can also hold it, though in practice the
browser itself was the culprit every time this came up). Fully closing the browser (not just its
windows — check `Get-Process msedge`/`Get-Process chrome` in PowerShell come back empty) clears
it; killing an individual lingering `node.exe` from `Get-CimInstance Win32_Process -Filter
"Name = 'node.exe'"` is the lower-friction alternative when you don't want to lose other browser
state. `npm run build:extension` alone (skips the `dist/` clean+assemble step) still works for
verifying the TypeScript/Vite side compiles while the lock is in place.
**A build that fails this way leaves `dist/chrome-extension/` half-deleted** (seen: only
`background.js` and an empty `native-host/` left) and the browser keeps running the extension
from it: no `manifest.json`/`window.html`, and the native host's `.bat` has no
`wisenet-udp-host.js` to run, so the host exits at once. Symptoms: no host process, and the ⚙️
Local WebSocket discovery server stuck on "Waiting for the native host". Check the build log
(not just its exit code) and `ls dist/chrome-extension/native-host/` after building with the
browser open, then reload the extension in `edge://extensions`/`chrome://extensions`.

## `npm install` from both WSL and Windows

**Switching between WSL bash and native Windows `npm install` breaks the other side's native
binaries**: this repo's `node_modules` sits on the same `/mnt/<drive>` (WSL) / `<drive>:\` (native
Windows) folder either environment can run `npm install` from, and Vite's `rollup`/`esbuild`
dependencies only keep the *current* platform's optional native binary
(`@rollup/rollup-<platform>-*`, `@esbuild/<platform>-*`) in `node_modules` after an install —
`package-lock.json` still lists every platform's variant, but only one is actually unpacked to
disk. Running an install from the other environment (e.g. a native Windows `npm run start` after
a WSL `npm install`, or vice versa) surfaces as `npm run build`/`npm run start` immediately
crashing with `Error: Cannot find module '@rollup/rollup-linux-x64-gnu'` (or a `win32-x64`/`-musl`
equivalent), citing npm's own known optional-dependency bug
(github.com/npm/cli/issues/4828) and suggesting a full `node_modules`+`package-lock.json` wipe —
that's overkill here. A plain `npm install` (no flags, no wipe) from whichever side just failed is
enough: npm adds that platform's missing binary packages alongside the other side's already-
installed ones without touching `package.json`/`package-lock.json` (both already declare every
platform as an optional dependency) — confirmed via `git diff` showing zero change to either file
after the fix. A transient `cp: cannot create regular file .../assets/...` / `ENOENT` on
`dist/shared-v2-preview/window.html` can also show up on the *first* build immediately after such
a cross-platform reinstall while `retryOnTransientFsError` exhausts its retries — this is the same
DrvFs/antivirus transient-lock class as the entry below (nothing was actually broken), and a
second plain `npm run build` right after succeeds cleanly.

## WSL2 and UDP broadcast

**WSL2 can't reach real UDP-broadcast devices**: run discovery-testing tools (native host,
`npm run start`) from a real Windows process, not inside WSL bash — WSL2's virtual/NAT
network isn't on the same broadcast domain as your physical LAN, so `dgram`/native UDP either
finds nothing or fails to bind at all, with no useful error either way. See `README.md`'s
networking note for the full explanation.

## `EALLOWREMOTE` on a fresh clone

**`npm install` fails with `EALLOWREMOTE` on a fresh clone**: `@melchi45/rtsp-over-websocket`
is a private GitHub Packages dependency — resolving it needs a `.npmrc` with
`@melchi45:registry=https://npm.pkg.github.com` plus an authenticated token
(`read:packages` scope), which isn't checked into the repo (see `.gitignore`). Run
`node scripts/setup-github-packages-auth.js <PAT>` once per machine before `npm install`.
Without that `.npmrc`, npm 11+'s `allow-remote: none` default blocks the tarball fetch because
the resolved download host (`npm.pkg.github.com`) doesn't match the *unconfigured* default
registry (`registry.npmjs.org`) — the fix is the `.npmrc`, not disabling `allow-remote`.

## Self-signed camera certificates

**Self-signed camera certificate → `net::ERR_CERT_AUTHORITY_INVALID`**: Chrome blocks the SUNAPI
HTTPS request at the browser level before any extension code sees it — this is a browser TLS
trust decision, not something `host_permissions`/`manifest.json` can override. The safe fix is
opening the camera's URL in a tab once and accepting the certificate exception; the extension
also has an opt-in "Bypass Untrusted Certificate (Native Host)" checkbox that avoids that manual
step via the native messaging host — see
[docs/native-https-proxy/](native-https-proxy/) (PRD/MRD/SRS/DESIGN/TC) for the full spec
before touching `src/common/scripts/nativeSunapiClient.ts` or
`native-host/wisenet-udp-host.ts`'s `httpRequest` command.
