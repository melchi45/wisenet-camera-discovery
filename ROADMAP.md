# Roadmap

Open items that are known but not yet scheduled or decided. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is picked up, move it to the README milestone it
ships in and delete it here.

## Next release (after v1.2.7)

`main` is ahead of the last tag, `v1.2.7` (2026-12-15), by PR #11–#24 plus the Capture modal fix
(see [README.md](README.md#milestones)). `package.json` is still `1.2.7`.

- **Undecided:** the version number (patch `1.2.8` or minor `1.3.0`, given the UI changes) and
  when to cut it.
- **How:** bump with `npm version <X> --no-git-tag-version` in a PR, then push a `v<X>` tag.
  `.github/workflows/release.yml` runs only on a `v*` tag push or a manual dispatch. Merging the
  version bump alone does not start a release.

## Player package: Esc/F11 and the fullscreen flag

Upstream issue: [melchi45/rtsp-over-websocket#6](https://github.com/melchi45/rtsp-over-websocket/issues/6).

`@melchi45/rtsp-over-websocket` handles `keyup` for Escape and F11 on the whole document and
toggles fullscreen from it, so Escape pressed anywhere on the page (for example, to close a
popup) toggles the player's fullscreen. Its `.fullscreen` getter can also disagree with
`document.fullscreenElement`.

- **Waiting on:** a fix in the package.
- **Then:** bump the dependency (and the version, see above). Re-check TC-22
  (`tests/window-ui-equivalence/backup-instant-screen-debug-modals.spec.ts`), which now waits for
  the player's `.fullscreen` value to settle, and simplify it if the fix makes the value stable.
- **Undecided:** whether to keep this page's FR-11.1 `changefullscreen` double-toggle (kept from
  the legacy page). It is the reason `.fullscreen` reads `false` while fullscreen, not the
  package. See `docs/window-ui/SRS.md` FR-11.1 and `MEMORY.md`.

## Changes in the working tree, not yet reviewed

These exist locally but have not gone through a PR.

- **Extension icons:** `src/chrome-extension/icons/icon-16.png`, `icon-128.png` and
  `icon-512.png` changed (each keeps its byte size). Undecided: whether to ship them.
- **Native host file modes:** in the working tree, `src/chrome-extension/native-host/install-host.sh`
  and `wisenet-udp-host.ts` lost their executable bit (`100755` → `100644`); the content is unchanged.
  This usually comes from editing on Windows. Undecided: the repository keeps `100755`, so the likely
  outcome is to discard this change (`git checkout -- <file>`), not commit it.
- **Log dock test:** `tests/window-ui-equivalence/log-dock.spec.ts` adds a `waitForOpenDock()`
  helper and changes TC-77d. Undecided: review and land it in its own PR.
