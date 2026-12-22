# Roadmap

Open items that are known but not yet scheduled or decided. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is picked up, move it to the README milestone it
ships in and delete it here.

## Player package fixes: waiting for the release

| | |
|---|---|
| Upstream | [melchi45/rtsp-over-websocket#8](https://github.com/melchi45/rtsp-over-websocket/pull/8), fixing [#6](https://github.com/melchi45/rtsp-over-websocket/issues/6) (Esc/F11, `.fullscreen` state) and [#7](https://github.com/melchi45/rtsp-over-websocket/issues/7) (`play()` after `stop()` resumed the stopped session) |
| Status (2026-12-22) | PR open. Checked here in Edge Canary on a real camera with a local build of it. |
| Already done here | The `changefullscreen` echo (FR-11.1) is removed (SRS v3.03); it would exit fullscreen with the fixed package. Works on 1.1.19 too. |

When the package release is out:

1. Bump `@melchi45/rtsp-over-websocket` (and this repo's version) in one PR.
2. Remove `videoControl.ts`'s `play()` `startTime` re-assignment, the FR-6.9 v3.02 workaround for #7.
3. Remove `stopPropagation()` on Escape in host popups if it was only there for #6 (check before removing).
