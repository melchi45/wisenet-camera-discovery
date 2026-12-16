# SRS — Toast Component

| | |
|---|---|
| Title | Toast Component — Software Requirements Specification (SRS) |
| Abstract | Functional requirements for `mountToastStack()`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.7) |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-16 | Youngho Kim | Initial SRS. |

## Functional requirements

- **FR-1 (mount)**: `mountToastStack({ id?, anchorId?, getAnchor?, maxVisible?, ariaLabel? })` appends one
  element (`id`, default `toast_stack`; class `toast-stack`; `role="region"`, `aria-live="polite"`)
  to `<body>` and returns `{ show, clear, destroy }`. Mounting again with the same `id` replaces the
  previous element.
- **FR-2 (placement)**: the stack is `position: fixed` and sits 12 px inside the anchor's top-right
  corner, clamped to the viewport. The anchor is `getAnchor()` when given (resolved on every
  reposition, so it can follow a changing element), else `anchorId`; with no anchor, or an anchor with an empty box, it sits at the
  viewport's top-right. Re-measured on every `show()`, on window `resize`, and on anchor resize
  (`ResizeObserver`). The stack never goes inside the anchor.
- **FR-3 (content)**: `show({ title, meta?, message?, detail?, tone?, durationMs?, onClick? })`
  creates a toast (`role="status"`, class `toast toast--<tone>`, default tone `info`) with every
  string set via `textContent`, never `innerHTML`. Empty optional strings render nothing.
- **FR-4 (order and limit)**: the newest toast is inserted first; when more than `maxVisible`
  (default 3) are active, the oldest are dismissed immediately.
- **FR-5 (auto-dismiss)**: each toast dismisses after `durationMs` (default 4000, minimum 500).
  `mouseenter` pauses its timer, keeping the remaining time; `mouseleave` resumes it with at least
  1 s left.
- **FR-6 (manual dismiss / click)**: the × button dismisses without triggering `onClick`. When
  `onClick` is given, clicking anywhere else on the toast calls it and then dismisses.
- **FR-7 (dismiss animation)**: dismissing adds `toast--leaving` and removes the element on
  `transitionend`, or after 250 ms at the latest (covers `prefers-reduced-motion`, where transitions
  are disabled).
- **FR-8 (clear / destroy)**: `clear()` dismisses all active toasts; `destroy()` also removes the
  listeners, the observer and the stack element.

## Non-functional requirements

- **NFR-1**: the stack has `pointer-events: none` (only toasts receive input), so it never blocks
  the video underneath.
- **NFR-2**: colors come from `window.css` custom properties, so light/dark themes both work.
