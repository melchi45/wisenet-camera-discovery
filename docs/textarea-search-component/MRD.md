# MRD — Textarea Search Component

| | |
|---|---|
| Title | Textarea Search Component — Market Requirements Document (MRD) |
| Abstract | Why the four log panels (Debug Information/Discovery/RTSP/ONVIF Information) needed sticky-scroll pause/resume and an in-panel search, and why a new component rather than folding this into `mountDisclosure()`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial MRD. |
| 1.1 | 2026-09-16 | Youngho Kim | User requested four follow-up additions after reviewing the initial feature: Escape-to-clear, a case-sensitive toggle, highlighting every match (not just the current one), and a Playwright test suite. The first two were straightforward SRS additions (FR-14/FR-15); the third needed a real design decision — see DESIGN.md's "Why a match gutter, not a full-text highlight overlay" for why a minimap-style gutter was chosen over the more obvious mirrored-text overlay technique. |
| 1.2 | 2026-09-16 | Youngho Kim | User reported the v1.1 focus-stealing fix hadn't actually resolved the symptom, plus a related "scroll doesn't stop" report, and asked for a better proposed design rather than a narrower patch. Root-caused as two separate bugs (see DESIGN.md) and fixed with a genuinely different interaction model (deferred reveal + a Search button, FR-19/FR-20) rather than another targeted patch to the old always-reveal-on-type design. |
| 1.3 | 2026-09-16 | Youngho Kim | User reported STILL being unable to reach a revealed match, describing it as the textarea's own scroll "freezing the page's scroll" — asked directly to treat the two as distinct concerns. Root-caused as two more real bugs, both in `revealMatch()`: it never scrolled the PAGE to bring an off-screen panel into view (only its own internal `scrollTop`), and that internal position itself ignored line-wrapping. Both fixed — see DESIGN.md. |
| 1.4 | 2026-09-16 | Youngho Kim | User reported the gutter tick for a revealed match continuously drifting upward — a deeper root cause than either bug in v1.3: trimming shifts every character after the cut, so a fixed `scrollTop` pixel position shows different (shifted) text over time regardless of preservation. Fixed by deferring trimming to a much higher ceiling while paused (FR-25). See `MEMORY.md`'s entry (an element's own internal scroll vs. whether the CONTENT under a fixed scroll position stays stable are independent concerns, on top of the earlier "internal scroll vs. page visibility" lesson). |

## Market context

Each of the four collapsible log panels (`docs/disclosure-component/`) force-scrolls to its bottom
on every appended line (`scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()`). That's the
right default for "watch live output," but it actively fights a user who scrolls up to read an
earlier line — especially on `#onvif_info`, which can receive one append per video frame — the view
snaps back to the bottom before they can finish reading. There is also no way to find a specific
line in a panel that can hold up to 100,000 characters (`docs/window-ui/SRS.md` FR-12.7) other than
scrolling and reading manually.

## Alternatives considered

| Approach | Why it was or wasn't chosen |
|---|---|
| **Leave as-is (status quo)** | Zero work, but doesn't address either problem the user asked to fix. |
| **Fold both behaviors into `mountDisclosure()`** | Rejected by explicit user answer. `mountDisclosure()`'s whole design (`docs/disclosure-component/DESIGN.md`) is strict progressive enhancement — it never generates markup, only enhances what's already in `window.html`. A search bar has no pre-existing markup to enhance; generating it from inside `mountDisclosure()` would make that guarantee panel-dependent (true for plain disclosures, false for log-panel ones) instead of a rule every caller can rely on. |
| **A separate component, composed alongside `mountDisclosure()`** (chosen) | Keeps `mountDisclosure()`'s existing contract intact for every caller (including the two non-log-panel disclosures this codebase could add later). The new component owns a narrower, still-reusable contract: "sticky-scroll + search for one `<textarea>`," usable on any panel that has one, disclosure or not. |

## Why sticky-scroll and search are one component, not two

Requested as a single behavior, not two independent ones: using the search box (a non-empty query)
must itself force sticky-scroll to pause (SRS FR-3) — otherwise an incoming log line could scroll a
found match out of view mid-search. Splitting them into two components would need one to reach into
the other's internal state on every keystroke for no benefit; combined, sticky-scroll's own
scroll-position tracking and the search box's forced-pause flag are just two inputs to the same
`shouldAutoScrollToBottom()` output.

## Why default-on (not opt-in) sticky-scroll, and no persistence (user-confirmed decisions)

- **Sticky-scroll pause triggers immediately** on any scroll away from the bottom (not after some
  pixel threshold) and **resumes immediately** on return to within a few pixels of it — an explicit
  fork presented to the user (`AskUserQuestion`) rather than assumed, matching the standard
  chat/log-viewer "stick to bottom" pattern.
- **No state persistence** (scroll-pause state, search query, or regex-mode) across reloads —
  same precedent as `docs/disclosure-component/MRD.md`'s "no persistence" call: this is transient
  viewing state, not a functional setting, and resets harmlessly every reload.
- **Regex support, case-insensitive, with a grayed example-pattern placeholder** — requested
  directly by the user; case sensitivity was not asked for and defaults to insensitive throughout
  (see DESIGN.md).
