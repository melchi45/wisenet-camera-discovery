# TC — Log Archive Component

| | |
|---|---|
| Title | Log Archive Component — Test Cases (TC) |
| Abstract | Manual test procedures for the real File System Access API flow, plus a pointer to the automated fake-backend coverage. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial TC. |

`showDirectoryPicker()` opens a real OS-level dialog Playwright cannot drive — automated coverage
(`tests/window-ui-equivalence/log-archive-and-settings.spec.ts`) monkey-patches
`window.showDirectoryPicker` to an in-memory fake (via `page.addInitScript()`, before `window.js`
runs) implementing just what `log-archive.ts` calls, covering TC-3..TC-8 below; run via
`npx playwright test tests/window-ui-equivalence/log-archive-and-settings.spec.ts`. TC-1/TC-2 (the
real picker dialog itself) and TC-9 (a real day-scale session) are manual-only.

| ID | Title | Preconditions | Steps | Expected result |
|---|---|---|---|---|
| TC-1 | Connecting prompts a real folder picker | Any panel, not yet connected | Click "💾 Save to file" | The OS folder picker opens; picking a folder shows `Connected: <folder>/` for that panel (FR-2). |
| TC-2 | Cancelling the picker leaves the panel unconnected | Picker open (TC-1) | Press Escape / click Cancel in the OS dialog | Status stays "Not connected", no error shown (FR-3); clicking the button again re-opens the picker. |
| TC-3 | Connecting from one panel connects all four | Fresh page, nothing connected | Click Debug Information's button, pick a folder | All four panels' status shows `Connected: <folder>/` without clicking their own buttons (FR-2). |
| TC-4 | Appended (trimmed) content lands in the file | A panel connected, generate enough real log lines to exceed 100,000 characters (e.g. leave ONVIF Information running with a live camera) | Open the panel's `<targetId>.1.log` in the chosen folder externally while the page keeps running | The file's content grows to match what's been trimmed off the live `<textarea>` (FR-5). |
| TC-5 | Rotation creates a new file at the configured threshold | A panel connected; lower the rotation threshold via the Settings Dashboard to something small (e.g. 1MB) for a quick test | Generate enough content to cross that threshold | A new `<targetId>.2.log` appears and becomes the one receiving further writes; `<targetId>.1.log` stops growing (FR-6). |
| TC-6 | Retention deletes old rotated files beyond the configured count | Set "Keep last N rotated files" to a small number (e.g. 2) via the Settings Dashboard; trigger several rotations (TC-5, repeated) | Check the folder's contents | Only the current file plus the most recent 2 rotated-out files remain — older ones are gone (FR-7). |
| TC-7 | Search covers content that's been rotated out of the live window | A panel connected, with content old enough to have both rotated to disk AND been trimmed from the live `<textarea>` | Search (commit: Enter/Search button/Next/Prev) for a string only in the rotated-out portion | A result list appears under the search bar showing the matching line(s), even though nothing shows in the live count/gutter for that same query (FR-8/FR-9). |
| TC-8 | Changing settings takes effect without a reload | A panel connected and actively rotating | Open the Settings Dashboard, change the rotation threshold | The very next rotation uses the new threshold — no page reload needed (FR-10). |
| TC-9 | A real long-running session stays memory-bounded | A panel connected, left running for an extended period against a live, chatty source (e.g. ONVIF metadata) | Watch the browser task manager's memory for that tab over time | Memory stays roughly flat (bounded by the live 100,000-char window + whatever's currently buffered) rather than climbing — the archived history lives on disk, not in the JS heap. |
