# TC — Toast Component

| | |
|---|---|
| Title | Toast Component — Test Cases (TC) |
| Abstract | Test cases for `mountToastStack()`, run through its ONVIF consumer. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.7) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-16 | Youngho Kim | Initial TC. |

Automated in `tests/window-ui-equivalence/onvif-event-toast.spec.ts` (new page only), run with
`npx playwright test tests/window-ui-equivalence/onvif-event-toast.spec.ts` after `npm run build`.
Toasts are produced by dispatching synthetic `meta` events (see `../window-ui/TC.md` TC-76).

| ID | Title | Preconditions | Steps | Expected result |
|---|---|---|---|---|
| TC-T1 | Click runs the action and dismisses | `#onvif_disclosure` closed | Pop one toast; click its message | `#onvif_disclosure` is open; no toast remains (FR-6). |
| TC-T2 | ×, duration, limit, order | Duration 1 s | Pop one, click ×; move the pointer away; pop 4 | × removes it; only 3 visible, newest (`Window: 4`) first; all gone within 3 s (FR-4, FR-5, FR-6). |
| TC-T3 | Hover pauses | Duration 1 s | Pop one; hover it 1.6 s; move away | Still visible while hovered; gone within 3 s after leaving (FR-5). |
| TC-T4 | Placement | Default layout | Pop one; measure | Stack is `position: fixed`, a `<body>` child, right edge within 40 px of the player element's right, top within 40 px of its top (FR-2). |
| TC-76g | Text only | — | Pop a toast whose Source value is `<img src=x onerror=...>` | Shown as text; no `<img>` in the stack; the handler never ran (FR-3). |
