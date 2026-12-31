# Event alerts with the window closed: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-31 | Youngho Kim | First version (ROADMAP F12). |

| ID | Requirement | Where | What |
|---|---|---|---|
| EA-1 | FR-2 | `tests/unit/event-watch.test.js` | Which lines are events |
| EA-2 | FR-2, FR-4 | same | Only what begins; the challenge is used again; nothing after stopping |
| EA-3 | FR-4 | same | Refused, locked, Basic and an unreadable account |
| EA-4 | FR-3 | same | An outage; cameras added, moved and removed |
| TC-EXT-19 | FR-1 to FR-4 | `tests/extension/` | Fake camera with Digest and the real native host: choose it, close the window, one notification with two events, not again within a minute, a changed password |

By hand, open: everything under "Not verified" in [SRS.md](SRS.md).
