# SRS — Switch Component

| | |
|---|---|
| Title | Switch Component — Software Requirements Specification (SRS) |
| Abstract | Functional and non-functional requirements for `mountSwitch()`'s option config, variants, and enhancement-target detection. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.0.2) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-28 | Youngho Kim | Split out of the original single-file `docs/switch-component.md`; added Title/Abstract/Author/Milestone/History metadata. |
| 1.1 | 2026-08-31 | Youngho Kim | Added FR-12: a disabled-radio visual style for the segmented radio-group target — needed by `device.ts` locking the HTTP/HTTPS toggle to the page's own protocol outside the extension (`docs/window-ui/SRS.md`). No `MountSwitchOptions` API change; the caller disables the native input(s) directly. |
| 1.2 | 2026-09-10 | Youngho Kim | FR-12 extended to the checkbox and button-group targets, requested directly by the user alongside `src/shared/`'s two new switches: `#talk_toggle` (checkbox, `#talk` disabled while not actively playing — previously entirely unwired, checking/unchecking it had no effect at all; `changetalk()` now calls the player's real `talk(flag)` method, an 'audioOut' control command, gated on `isplay` the same way `mute()`/`unmute()` already are) and `#mute_toggle` (button-group, `#unmute`/`#mute` restyled from plain buttons, existing click listeners/`onchangemute()` disabled-toggling untouched). Both needed real disabled styling — the checkbox target had none at all (`:disabled` on a `display:none` input has no visual path without CSS naming it explicitly), and the button-group target's own custom `background`/`color` isn't reset by a browser's native disabled rendering on its own. See `docs/architecture.md`'s switch component section and `MEMORY.md` for the caller-side detail. `src/shared-v2/`'s `audio.ts` has the identical `#talk`/`#unmute`/`#mute` markup and the same un-wired `#talk` (disabled-toggled, `.talk()` never called) — left unfixed here, out of scope (the user's request was specifically against `src/shared/window.html`). |
| 1.3 | 2026-09-10 | Youngho Kim | Added FR-13 (`icon` option content, `'mic'` glyph via CSS `mask-image`) and FR-14 (`'icon-toggle'` variant — a single icon element, color-only state, checkbox targets only), requested directly by the user for `src/shared-v2/`'s `#talk_toggle`, correcting a first attempt: FR-13 alone, applied to the existing `'segmented'` variant with both options given `icon: 'mic'`, rendered as two separate mic-icon pill segments — visually "two microphones," not the single color-changing one the user actually wanted, which FR-14 is. Disabled styling (FR-12) extended to the new variant too. `src/shared/window.html`'s own `#talk_toggle` is untouched — this request was specifically against `src/shared-v2/`. |

## Interface

```ts
export interface SwitchOptionConfig {
  value: string;       // checkbox: options[0]=unchecked, options[1]=checked.
                         // radio group: must match a radio's `value` attribute.
                         // button group: must match a button's `data-value` attribute.
  label?: string;        // visible text (also the accessible name in dot mode)
  dot?: boolean;          // render a colored dot instead of the label text
  dotColor?: string;      // CSS color for the dot; defaults to var(--accent)
}

export type SwitchVariant = 'slider' | 'segmented';

export interface MountSwitchOptions {
  containerId: string;                // id of the EXISTING wrapper element to enhance
  variant?: SwitchVariant;             // 'slider' (checkbox only, 2 options) | 'segmented' (default)
  options: SwitchOptionConfig[];       // 2 = On|Off or Text1|Text2, 3+ = N-way
  onChange?: (value: string) => void;  // fires on user interaction only, not on setValue()
}

export interface SwitchController {
  getValue(): string;
  setValue(value: string): void;  // does not fire onChange, same as assigning .checked/.value directly
  destroy(): void;                 // best-effort; see DESIGN.md
}

export function mountSwitch(config: MountSwitchOptions): SwitchController;
```

## Functional requirements

- **FR-1 (basic On|Off)**: `options` of length 2, default labels `"Off"`/`"On"` when `label` is
  omitted, `variant: 'slider'` for the classic knob look or `variant: 'segmented'` for the pill
  look.
- **FR-2 (Text1|Text2)**: `options` of length 2 with custom `label`s (e.g.
  `{value:'http',label:'HTTP'}`/`{value:'https',label:'HTTPS'}`), `variant: 'segmented'` — a
  checkbox target is inherently 2-state, so this is the same code path as FR-1, only the labels/
  values differ.
- **FR-3 (N-way)**: any `options` array of length 3+, `variant: 'segmented'` only — a checkbox
  target (FR-1/FR-2) rejects more than 2 options (see FR-7); a radio group or button group is
  required for 3+.
- **FR-4 (dot mode)**: `dot: true` on any option renders a small colored circle (`dotColor`,
  default `var(--accent)`) instead of the option's `label` text; `label`, if given, is still used
  as the dot's `title`/`aria-label`.
- **FR-5 (checkbox enhancement target)**: a container holding a single `<input type="checkbox">` is
  enhanced as a 2-state switch — `options[0]` = unchecked, `options[1]` = checked.
- **FR-6 (radio-group enhancement target)**: a container holding 2+ `<input type="radio">` sharing a
  `name` is enhanced as an N-state switch — each radio is matched to an `options[]` entry by its
  `value` attribute; an existing `<label for="radioId">` is reused if present, otherwise created.
- **FR-7 (button-group enhancement target)**: a container holding 2+ `<button>` is enhanced as an
  N-state switch — each button is matched to an `options[]` entry by its `data-value` attribute;
  state is tracked via a `.active` class plus `aria-selected`, same mechanism the pre-existing
  timeline-range toggle already used.
- **FR-8 (validation)**: `mountSwitch()` throws if `options.length < 2`; if the enhancement target
  is a checkbox and `options.length !== 2`; or if `variant: 'slider'`/`'icon-toggle'` (v1.3, FR-14)
  is requested against a non-checkbox target.
- **FR-9 (idempotency)**: a second `mountSwitch()` call for the same `containerId` is a no-op past
  the DOM-enhancement step (guarded by `data-switch-mounted`) — see [DESIGN.md](DESIGN.md).
- **FR-10 (no markup generation)**: `mountSwitch()` never creates the native input(s)/button(s)
  themselves — only sibling label/knob elements and CSS classes around whatever already exists in
  `containerId` — see [DESIGN.md](DESIGN.md).
- **FR-11 (`setValue()` is silent)**: `SwitchController.setValue()` writes the underlying DOM state
  directly and does not fire `onChange` — matches assigning `.checked`/`.value` on a native input
  directly, never a synthetic user interaction.
- **FR-12 (disabled radio options, v1.1; extended to checkbox/button-group targets, v1.2)**: for a
  radio-group target (FR-6), setting `.disabled = true` on the underlying `<input type="radio">`s
  natively prevents toggling (the radio is `display: none`, so this has no visual effect on its own
  without the option below) and is styled the same as this codebase's existing disabled-button look
  (`--button-disable-color`/`--button-disable-font-color`, not a new palette) via
  `.ws-switch--segmented input:disabled + .ws-switch-option`. **As of v1.2**, the same treatment
  applies to the checkbox target (FR-5) — `.ws-switch--segmented input[type="checkbox"]:disabled ~
  .ws-switch-option` — and the button-group target (FR-7) — `.ws-switch--segmented
  button.ws-switch-option:disabled`, needed directly (unlike the hidden-input cases, a disabled
  `<button>` is itself the visible element, so its custom `background`/`color` need spelling out
  explicitly rather than relying on any native disabled rendering). In every case, the option
  reflecting the *current* state stays fully accented even while disabled (so the switch still shows
  which value is in effect); only the non-current option grays out. There is no `MountSwitchOptions`
  flag for any of this — the caller disables the native input(s)/button(s) directly, the same way it
  would on any other native form control; `mountSwitch()` doesn't need to know about it. First real
  callers: `src/shared/`'s `#talk_toggle` (checkbox, disabled while not actively playing) and
  `#mute_toggle` (button-group, `#unmute`/`#mute` disabled depending on current mute state) —
  requested directly by the user alongside those two new switches.
- **FR-13 (icon content, v1.3)**: `icon: 'mic'` on any option renders a named icon (a CSS
  `mask-image`, `background-color: currentColor`) instead of the option's `label` text — same
  fallback-to-accessible-name/tooltip behavior `dot: true` (FR-4) already has, and mutually exclusive
  with it (`dot` wins if both are set). Unlike `dot`, the icon has no shape of its own to convey state
  — its *color* is whatever `currentColor` resolves to at that element, which is already state-driven
  for every existing variant (segmented's `.active`/`:checked` rule, icon-toggle's own `:checked` rule
  below), so "an icon that changes color" needs no new color logic, only the shape. First (and
  currently only) named icon: `'mic'` (`src/shared-v2/`'s `#talk_toggle`, replacing that switch's
  previous plain "Off"/"On" text — requested directly by the user).
- **FR-14 (`'icon-toggle'` variant, v1.3)**: a third `variant`, checkbox targets only (same
  restriction FR-1's `'slider'` has, and validated the same way, FR-8) — a single icon element (from
  `options[1].icon`, falling back to `options[0].icon` if the checked-state option has none) whose
  color alone shows state (`color: var(--text-muted)` unchecked, `var(--accent)` checked, via a plain
  `:checked ~` CSS rule), plus a circular hover background (`var(--accent-soft)`) as the "this is
  interactive" affordance a segmented switch's two labeled pill segments already convey without it.
  Unlike every other variant (including `'slider'`, which still renders two conceptual states — knob
  position on a track), only **one** option's content ever exists in the DOM; the two `options[]`
  entries otherwise still drive `value`s/labels exactly like FR-5 says. Disabled styling (FR-12)
  extended to this variant too: `:disabled ~ .ws-switch-icon-toggle-label` grays the icon and drops
  the hover background. Requested directly by the user for `#talk_toggle` as a follow-up correction
  to FR-13's first landing — an initial `'segmented'` + `icon: 'mic'` attempt (two pill segments, each
  showing the same mic icon) read as "two microphones" rather than one icon whose color changes; this
  variant is what the user actually wanted.

## Non-functional requirements

- **NFR-1 (accessibility — button-group)**: `role="tablist"`/`role="tab"`/`aria-selected` preserved,
  matching the pre-existing timeline-range toggle.
- **NFR-2 (accessibility — checkbox/radio)**: real `<label for="...">` elements provide native
  label/control association.
- **NFR-3 (accessibility — dot mode)**: a dot-mode option is never text-only in the accessibility
  tree — its `aria-label`/`title` is always set from `label` (or the option's raw `value` as a
  fallback).
- **NFR-4 (theming)**: `switch.css` reuses `window.css`'s `--accent`/`--surface`/`--border-color-
  strong`/etc. custom properties and defines no colors of its own, so a switch always matches the
  page's current light/dark theme.
- **NFR-5 (no new dependency)**: pure DOM APIs, no new `package.json` dependency.
