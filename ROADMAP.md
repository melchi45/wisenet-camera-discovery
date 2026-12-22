# Roadmap

Open items that are known but not yet scheduled or decided. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is picked up, move it to the README milestone it
ships in and delete it here.

## Player package: Esc/F11 and the fullscreen flag

| | |
|---|---|
| Upstream issue | [melchi45/rtsp-over-websocket#6](https://github.com/melchi45/rtsp-over-websocket/issues/6), opened 2026-12-17 |
| Status (2026-12-22) | Open, no comments, no upstream commit or release since it was filed. This repo uses 1.1.19. |
| Blocks | Nothing. Both effects below are worked around or tolerable today. |

What the package does:

- **Escape and F11 anywhere on the page** toggle the player's fullscreen. The package handles
  `keyup` on the whole document, so Escape pressed to close a popup or leave a text field also
  toggles fullscreen.
- **The `.fullscreen` value lags.** It flips about 100 ms after `document.fullscreenElement` is
  set. In this page it then reads `false` while fullscreen, because of the page's own FR-11.1
  `changefullscreen` double-toggle (kept from the legacy page), not the package.

What happens here when the package is fixed:

1. Bump `@melchi45/rtsp-over-websocket` and the version in one PR (`npm version <X>
   --no-git-tag-version`).
2. Re-check TC-22 (`tests/window-ui-equivalence/backup-instant-screen-debug-modals.spec.ts`). It
   now waits for the player's `.fullscreen` value to settle; simplify it if the value becomes
   stable.

Undecided, independent of the upstream fix:

- **Keep or drop FR-11.1's double-toggle.** Dropping it would make `.fullscreen` read correctly on
  this page, but it is a deviation from the legacy page and needs a `docs/window-ui/` entry. See
  `docs/window-ui/SRS.md` FR-11.1 and `MEMORY.md`.
- **Work around the Escape problem in this page** (for example, ignore the player's toggle while a
  popup is open) instead of waiting. Not started: it would patch around package behavior that the
  issue asks to change.
