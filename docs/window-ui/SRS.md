# SRS — Window UI Full Specification & Reimplementation

| | |
|---|---|
| Title | Window UI Full Specification & Reimplementation — Software Requirements Specification (SRS) |
| Abstract | Complete functional requirements for every control and behavior in `window.html`/`window.ts`, grouped by panel, plus the known-dead-controls list. |
| Status | Draft |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.0.2) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-28 | Youngho Kim | Initial SRS, derived from a full-file read of `window.html`/`window.ts`. |
| 1.1 | 2026-08-28 | Youngho Kim | FR-3.1: corrected to state `#player_list` (and its `<label>`/`change` listener) is *created* at setup, not pre-existing markup — found via Playwright equivalence testing (Phase 4): `src/shared-v2/window.html` has no `#player_list` element, so the first implementation crashed on load (`playerEvents.ts`'s option-append hit `null`) before `setupDiscovery()` ever ran. |
| 1.2 | 2026-08-28 | Youngho Kim | Added FR-15.4: an entire startup initial-state block (today's-date defaults for date fields, initial disabled/unchecked state for a dozen controls) was missing from the original SRS pass entirely — found via TC-17's `#end_date` mismatch during Playwright equivalence testing. |
| 1.3 | 2026-08-28 | Youngho Kim | FR-7.6: added the `fit()`-to-item-range requirement — reported by the user against a real device (Search Timeline returned valid data but rendered nothing, because the legacy hardcoded-to-"today" window doesn't contain non-today recordings). A deliberate divergence, not a spec-completeness fix. |
| 1.4 | 2026-08-28 | Youngho Kim | FR-7.3: documented the `{TimeLineSearchResults: [...]}` response envelope and the `display: "block"` detail — a real fidelity bug in `src/shared-v2/` (not a deviation): the first implementation passed the whole envelope to `updateTimeline()` instead of unwrapping it, silently rendering nothing against a real device. `tools/mock-sunapi-server/`'s fixture had the same unwrapped shape, so equivalence testing never caught it — only real-device testing did. |
| 1.5 | 2026-08-28 | Youngho Kim | FR-7.6: retracted v1.3's `fit()` requirement — a misdiagnosis, not a real bug (`vis.Timeline` already auto-fits on `setItems()`); the added `fit()` call broke rendering at real data volume instead of fixing anything. See DESIGN.md's retracted deviation entry. |
| 1.6 | 2026-08-28 | Youngho Kim | Added FR-15.5: `sunapiInitInFlight` guard + same-value check on username/password handlers, eliminating redundant `initSunapiManager()` chains — a real-device performance report traced to this via CPU profiling, not vis.Timeline rendering itself. |
| 1.7 | 2026-08-28 | Youngho Kim | Added FR-7.8: SUNAPI-driven Calendar search — a `src/shared-v2/`-only feature (no `src/shared/` equivalent), gated on Playback mode + SUNAPI On, requested directly by the user. Language/Rule pickers feed `eventrules.cgi`'s `getDynamicRulesOptions`/`getDynamicRules` (added to `rtsp-over-websocket`'s `SunapiManager.ts` earlier this session); the Calendar itself is a new reusable component, `docs/calendar-component/`. |
| 1.8 | 2026-08-28 | Youngho Kim | FR-7.8.2: corrected against a real device's `eventrules.cgi?msubmenu=dynamicrules` response — the Rule dropdown is `getDynamicRules()`'s own `Rules` array filtered by channel (value `Rule<N>`, label `RuleName`), not a `getDynamicRulesOptions()`/`getDynamicRules()` merge keyed by `EventSources[].Type`; the Timeline endpoint's `Type` param only accepts the former. Reported directly by the user with the real response JSON. |
| 1.9 | 2026-08-28 | Youngho Kim | FR-7.8.2: corrected the `Rule<N>` numbering — the Timeline endpoint's `Type=Rule<N>` is 1-based, one higher than `getDynamicRules()`'s own 0-based `Rule` field (`Rule: 0` → `Type=Rule1`, not `Type=Rule0`). Reported directly by the user immediately after v1.8 landed. |
| 1.10 | 2026-08-28 | Youngho Kim | FR-7.8.2: added an `"All"` option (value `"All"`) as the Rule dropdown's default, matching `getTimeline()`'s own default `type` — reported by the user with the exact expected query (`...&Type=All`). |
| 1.11 | 2026-08-28 | Youngho Kim | FR-7.8.4: added a first-call barrier so `getCalendarSearch()` waits for `getDeviceInfo()` to settle before firing, when the panel is freshly shown — mitigates a real, confirmed race in the vendored `@melchi45/rtsp-over-websocket` library's digest-auth retry counter, reported by the user as an intermittent 401 on a real device. See `MEMORY.md`. |
| 1.12 | 2026-08-28 | Youngho Kim | FR-7.8.5: `getOverlappedIdList()`/`getTimeline()` are now sequenced, not concurrent — the same digest-auth race as FR-7.8.4 v1.11, reported by the user again against `getTimeline()` specifically on a day click. See `MEMORY.md`. |
| 1.13 | 2026-08-28 | Youngho Kim | The Playback Calendar's own `#playback_calendar` container had `class="field"` — meant for label+input pairs, not this component's root — which forced `display:inline-flex`, laying its header/weekday-row/day-grid out horizontally instead of stacked. Removed the class; no other change. Reported by the user with a screenshot. |
| 1.14 | 2026-08-28 | Youngho Kim | FR-7.6: rewrote the vis.Timeline render — single `"All"` group with automatic stacking instead of fixed Normal/Event rows, dynamic per-`Type` coloring instead of a fixed detection-type enum, reduced `maxHeight`. Reported by the user (misalignment, too tall, wanted Normal+Event merged with Rule-based color-coding). Also surfaced a separate, unrelated, still-open bug — see the new note in FR-7.6 above and `MEMORY.md`. |
| 1.15 | 2026-08-31 | Youngho Kim | FR-7.6: v1.14's auto-stacked `"All"` group still grew too tall on genuine time-overlap (the exact case `stack: true` adds sub-rows for) and couldn't tell distinct Rules apart. Changed to `stack: false` (one literal line for `"All"`) + one added row per distinct Rule# found in the results, `height: 'auto'` (was fixed `maxHeight: '60px'`), and Rule#-keyed (not first-seen-order) color assignment. Reported by the user immediately after v1.14 shipped. |
| 1.16 | 2026-08-31 | Youngho Kim | FR-7.6: replaced `vis.Timeline` entirely with a new custom widget, `src/component/event-timeline/` (own MRD/PRD/SRS/DESIGN/TC set, `docs/event-timeline-component/`) — reported by the user with a reference screenshot of a different app's dark "ONVIF Timeline" view; `vis.Timeline` has no native overview/minimap concept to reskin that request onto, so a reskin (offered as an alternative) couldn't reach it. The v1.14/v1.15 "still-open positioning bug" note no longer applies to `src/shared-v2/` as of this change (still open in `src/shared/`'s own untouched original). |
| 1.17 | 2026-08-31 | Youngho Kim | FR-7.6: Timeline result items/rows now display each Rule's configured `RuleName` (e.g. `"MD 1"`) instead of the raw `Type` string (e.g. `"Rule3"`), resolved via a new `state.dynamicRuleEntries` cache (populated by FR-7.8.2's `getDynamicRules()` call) with the same `Type=Rule<N>` = entry's 0-based `Rule` + 1 offset used there; `"Normal"` items are untouched (not rule data, never looked up). Falls back to the raw `Type` string when no matching/named rule is cached. Reported directly by the user with a real device's `eventrules.cgi`/`recording.cgi` responses confirming `"Rule3"` should display as `Rule: 2`'s `RuleName`. |
| 1.18 | 2026-08-31 | Youngho Kim | FR-7.6: `onSelect` now sets and enables both Manual Start Time and Manual End Time for every clicked item, `"Normal"`-classed items included — DEVIATION from legacy behavior, which special-cased `"Normal"` to null `endTime` and disable the End Time fields with no documented reason, despite `recording.cgi` always returning a real `EndTime` for every result row. Requested directly by the user. See `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior". |
| 1.19 | 2026-08-31 | Youngho Kim | FR-7.6: `resolveEventLabel()`'s Rule→RuleName lookup now also requires the candidate rule's `EventSources[].Channel` to match the currently selected player's 0-based channel (the same value sent as the search's own `ChannelIDList`) — `getDynamicRules()` is device-wide, not channel-scoped, and `Rule` numbers aren't guaranteed unique across channels, so matching on `Rule` alone risked resolving to a different channel's same-numbered rule. Reported directly by the user, connecting `eventrules.cgi`'s `EventSources[].Channel` field to the exact `ChannelIDList` value already used elsewhere (FR-7.8.2/FR-7.8.5). |
| 1.20 | 2026-08-31 | Youngho Kim | FR-7.8: `updatePlaybackSunapiUIVisibility()` now also hides `#timeline` when Play Type switches to Live — previously only `#playback_control`/`#playback_control_calendar` were toggled, leaving a prior Playback search's timeline visibly stuck on screen after switching to Live. Reported directly by the user ("Date picker hides, timeline doesn't"). Also corrected this function's file reference (`playbackCalendar.ts`, not `playback.ts`). |
| 1.21 | 2026-08-31 | Youngho Kim | FR-7.8.4: `#channel` changes now also re-trigger `getCalendarSearch()` for the currently-displayed month via a new `refreshCalendarSearchForChannelChange()`, mirroring FR-7.8.2's `refreshRuleSelectForChannelChange()` — its channel-scoped highlighted-recorded-days data previously had no channel-change refresh at all, staying stuck on the previous channel's recordings until manual month navigation. Reported directly by the user, who also confirmed the precondition: this (like every FR-7.8 request) only fires when Play Type is Playback, enforced by the same "panel visible" guard `refreshRuleSelectForChannelChange()` already uses. |
| 1.22 | 2026-08-31 | Youngho Kim | Added FR-7.8.6: a complete 5-part "channel change during Playback" scenario, reported directly by the user — Calendar data refresh (superseding v1.21's narrower version), `#timeline` hide, Overlapped Id reset+hide, Manual Start/End Time reset+hide, and player `stop()`. Implemented as one new `resetPlaybackSearchStateForChannelChange()` replacing v1.21's `refreshCalendarSearchForChannelChange()`; `runMonthSearch()` gained a `revealSearchArea` parameter (default `true`) so this function's own re-fetch doesn't undo its own hiding of `#calendar_search_area`. See `docs/window-ui/DESIGN.md`'s new flow diagram and `MEMORY.md`. |
| 1.23 | 2026-08-31 | Youngho Kim | FR-7.8.2: `#event_rules_type` moved from its own field-row (next to Language) into `#calendar_search_area`, positioned immediately before Overlapped Id — it's a Timeline search filter like the fields after it, not a device-wide setting like Language, so it now shows/hides on the same timing (hidden until the month search first resolves, hidden again by FR-7.8.6's channel-change reset). Reported directly by the user. FR-7.8.5 updated to unconditionally re-show `#calendar_search_area` on day click, since a day stays clickable regardless of that container's own hidden state (surfaced by this move interacting with FR-7.8.6's channel-change reset — without it, a day click right after a channel change, with no month navigation in between, would populate fields into a still-hidden container). |
| 1.24 | 2026-08-31 | Youngho Kim | FR-7.8.2: `#event_rules_type` gained its own `change` listener — selecting a different Rule now immediately re-fetches `getTimeline()` with the new `Type` for the already-set date range/Overlapped Id and redraws `#timeline`, instead of only taking effect on the next day click. New `runCalendarTimelineSearch()` factored out of FR-7.8.5's `runOverlappedAndTimelineSearch()` (shared `buildCalendarSearchTimeRange()` helper) so a Rule change re-fetches only the Timeline query, not Overlapped Id too. Reported directly by the user with the real `recording.cgi?msubmenu=timeline` request that should reflect the newly-selected Rule. |
| 1.25 | 2026-08-31 | Youngho Kim | FR-7.6: `updateTimeline()` now filters `Results[]` by `eventAppliesToChannel()` before building any row/item — a real device's Timeline response has been observed including a different channel's Rule events (e.g. CH2's `Rule5`/`Rule6`/`Rule8`/`Rule9` while CH1 was queried), which previously rendered as extra, wrongly-scoped rows. Reported directly by the user with a screenshot of the live timeline. Kept, not filtered: `"Normal"` (always belongs to the queried channel) and any `Rule<N>` with no cached `state.dynamicRuleEntries` match at all (can't be judged either way). |
| 1.26 | 2026-09-01 | Youngho Kim | FR-6.9: the `statechange` handler's `STOPPED` branch now also nulls the player's `startTime`/`endTime` — previously only `PAUSED`/`STOPPED`'s custom-time marker (FR-14) was cleared, leaving the `rtsp-over-websocket` player's own start/end time fields stuck on whatever range the last playback used. Requested directly by the user. `src/shared-v2/` only, `videoControl.ts`'s `onstatechange()`. |
| 2.0 | 2026-08-31 | Youngho Kim | Major Playback search redesign, reported directly by the user via a 5-item request plus a follow-up clarification. FR-7.1-7.4 rewritten: the manual flow's typed-date-range search (`#search_overlapped_id`/`#search_date`/`#start_date`/`#end_date`/`#support_end_time`/1 Day-3 Month toggle/`#search_timeline`) is retired — search is now driven entirely by the shared Event Timeline widget's own 1H/6H/1D/1W/1M/1Y preset buttons (anchored to real "now"), with a default "1 day ending now" search auto-firing on entering Playback. Manual Start/End Time moved into that same widget as "Selected Time" (`docs/event-timeline-component/SRS.md` FR-13), used by both this manual flow and FR-7.8's Calendar panel — fixing a latent bug where `onSelect` always wrote to the manual flow's fields even while the Calendar flow was active. FR-7.8.2/7.8.4/7.8.5/7.8.6 updated: `#calendar_start_date`/etc. retired in favor of internal `currentCalendarSearchRange` state; a Calendar-side preset click re-runs the same Overlapped Id + Timeline sequence for `[now-preset, now]` instead of a clicked day's own range. See `docs/window-ui/DESIGN.md`'s corresponding rewrite and `MEMORY.md` for the full scope-discovery narrative. |
| 2.1 | 2026-08-31 | Youngho Kim | FR-7.1/FR-7.8: Control:/Seeking Date/Seeking Time/BestshotFilter (`#playback_video_controls`, new) split out of `#playback_control` into their own sibling, gated on Playback mode alone (`isPlayback`) rather than on `showManual` — these are video-playback controls, not manual-flow search UI, so `updatePlaybackSunapiUIVisibility()` hiding all of `#playback_control` whenever the Calendar/SUNAPI flow was active had been hiding Seeking Date/Time (and Forward/Backward/Speed) along with it too, for no reason tied to search mode. Reported directly by the user (Seeking Date/Time not visible while testing the FR-14 draggable marker below). See `docs/event-timeline-component/SRS.md` FR-14. |
| 2.2 | 2026-08-31 | Youngho Kim | FR-7.7: `playback` mode's separate `#seeking_date`/`#seeking_time` display (added v2.1's `#playback_video_controls`) retired — unified into the same `#timestamp_date`/`#timestamp_time` pair `live` mode already used (`updateTimestampReadout()`, shared by both cases), per the user's explicit request. `#playback_video_controls` no longer contains Seeking Date/Seeking Time fields at all (Control:/ISO checkbox/BestshotFilter remain). The Event Timeline's drag-seek handler (`onCustomTimeSeek`, `docs/event-timeline-component/SRS.md` FR-14) now also force-resets the player to forward speed (`playSpeed = '1'`) on every drag-seek, as a mitigation for a reported reverse-playback symptom (most likely cause: a stale negative `#speed` selection persisting across an unrelated seek) — not verified against real hardware. |
| 2.3 | 2026-08-31 | Youngho Kim | FR-7.7: `#timestamp_time` widened to `160px` — legacy's own sizing was too narrow to display the full `00:00:00.000`. Reported directly by the user. |
| 2.4 | 2026-08-31 | Youngho Kim | FR-7.7: `#timestamp_date` widened to `140px` — same underlying cause as v2.3, just for the date field: legacy's `100px` was too narrow to render the full `2026-09-01` in a disabled native date input, clipping the last digit and visually leaving a trailing `-`. Reported directly by the user. |
| 2.5 | 2026-08-31 | Youngho Kim | Added FR-4.10: `#http_type_toggle` locked to `document.location.protocol` outside the extension (`src/shared-v2/`-only — a `chrome-extension://` page has no such scheme to match). Requested directly by the user, who is planning further Chrome-Extension-vs-web-access differences beyond this one. |
| 2.6 | 2026-08-31 | Youngho Kim | FR-1.2: `#auto_discovery_toggle` now calls `socket.start()`/`socket.stop()` outside the extension, matching what disabling `#init`/`#disconnect` implied was already happening. Reported directly by the user as a Chrome-Extension-vs-web-access difference. |
| 2.7 | 2026-08-31 | Youngho Kim | FR-4.10: fixed `discovery.ts`'s device-selection handler silently overriding the http/https lock (a disabled radio can still be re-checked via script) whenever a discovered device was selected. Reported directly by the user as the lock appearing "reversed" — it was actually fine on load, only broken by the very next device click. |
| 2.8 | 2026-08-31 | Youngho Kim | FR-4.10: v2.7 was incomplete — the real trigger was `playerEvents.ts`'s `onchangeport()` unconditionally setting `player.https` from the selected device's port, one hop upstream of the `'changeprotocol'` event `onchangeprotocol()` reacts to. Guarded both. Reported directly by the user with an exact repro showing the bug still reproduced after v2.7. |
| 2.9 | 2026-08-31 | Youngho Kim | FR-4.10: `#port`/`player.port` now get the same lock as the http/https radios — outside the extension, device selection defaults the port to `80`/`443` matching the locked scheme instead of the selected device's own advertised port. Requested directly by the user. |
| 2.10 | 2026-08-31 | Youngho Kim | FR-7.6: `"Normal"` now also gets its own detail row (when present), same as any distinct Rule# — previously only ever shown merged into `"All"`. Requested directly by the user. |
| 2.11 | 2026-08-31 | Youngho Kim | FR-7.6: an empty (but valid) `Results[]` no longer skips mounting the timeline entirely; `updateTimeline()`'s own requested date range is threaded through as the widget's `dataRange` so 1H/6H/1D/1W/1M/1Y (and the initial default search) always show their full requested period, empty or not. Also: the overview row's own track now responds to mouse wheel zoom (`docs/event-timeline-component/SRS.md` FR-5 v2.7), matching the detail-rows area. Requested directly by the user. |
| 2.12 | 2026-09-01 | Youngho Kim | FR-7.6: `eventAppliesToChannel()` fixed to check *every* `state.dynamicRuleEntries` entry sharing a Rule number, not just the first one `.find()` happens to land on. Reported directly by the user comparing a real device's raw `recording.cgi` Timeline response against the rendered timeline: when the same numeric Rule is configured separately per channel (the same fact FR-7.6 v1.25's cross-channel-leak fix already relies on), a `.find()` keyed on Rule number alone could match a *different* channel's entry first and wrongly reject a legitimate same-channel event whose own entry sat elsewhere in the array — making the rendered timeline visibly sparser than the camera's actual data. `resolveEventLabel()` (v1.19) already matched Rule number AND channel together in one predicate; `eventAppliesToChannel()` now does the same. |
| 2.13 | 2026-09-01 | Youngho Kim | Added FR-3.4: `#password` is now `type="password"` (was `type="text"`, plaintext) with a show/hide eye-icon toggle button (`#password_toggle`). New-page-only — `src/shared/`'s own `#password` is untouched (still `type="text"`, no toggle); see DESIGN.md's Deviations list. Requested directly by the user. |
| 2.14 | 2026-09-01 | Youngho Kim | FR-7.1/FR-7.8.2/FR-7.8.4/FR-7.8.5/FR-7.8.6: Overlapped Id moves out of `#overlapped_id_area`/`#calendar_overlapped_id_area` into the shared Event Timeline widget's own toolbar (`docs/event-timeline-component/SRS.md` FR-15 v2.11), immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons — the same single-canonical-control move v2.0 already did for Selected Time. `playbackCalendar.ts`'s `runCalendarTimelineSearch()` (the Rule-change handler, which doesn't re-fetch Overlapped Id) now reads the query's `overlappedId` from the widget's own live selection when it's still valid for the currently-cached list, falling back to that list's default otherwise, and threads it back into `updateTimeline()` so the remount doesn't silently reset it. Requested directly by the user. |
| 2.15 | 2026-09-01 | Youngho Kim | FR-7.8.2: `#event_rules_type` (Rule) moves out of `#calendar_search_area` into the shared Event Timeline widget's own toolbar (`docs/event-timeline-component/SRS.md` FR-16 v2.12), immediately left of Overlapped Id — same move as v2.14. `playbackCalendar.ts` mounts an empty-rows/items "shell" instance of the widget (`ensureEventTimelineShell()`) as soon as Rule data is ready so it's interactive before the first day/preset click, unlike Overlapped Id which stays absent until real search data exists; a real search later destroys and replaces the shell via `updateTimeline()` exactly like any other remount. `#playback_control_calendar` and `#timeline` are now laid out side by side (`.playback-calendar-timeline-row`, `src/shared/css/window.css`) instead of stacked, with `#playback_calendar`'s own `.field-row` flex-shrink bug (leaving a wide blank gap between the calendar grid and `#timeline`) fixed alongside it. Requested directly by the user. |
| 2.16 | 2026-09-01 | Youngho Kim | FR-7.8.1: `#event_rules_language` moves out of `#playback_control_calendar` into the Device panel's `#time_info` row, immediately left of `#is_android` — always visible regardless of Play Type, fetched (`getDeviceInfo()`) as soon as SUNAPI turns On (`device.ts`'s `on_change_use_sunapi_client()` → `playbackCalendar.ts`'s new `fetchDeviceLanguage()`) instead of waiting for this Calendar panel to first show. `initPlaybackCalendarPanel()` reuses that fetch's own settlement as `runMonthSearch()`'s first-call digest-auth-race barrier (see FR-7.8.4) in place of fetching `getDeviceInfo()` itself. FR-7.8.2's Rule fetch is unaffected — it still reads this same select's value once the Calendar panel shows, just a value that's normally already known by then. Requested directly by the user. |
| 2.17 | 2026-09-01 | Youngho Kim | Two visibility-toggle fixes in `updatePlaybackSunapiUIVisibility()`, both explicit `isPlayback`-driven `style.display` toggles matching `#playback_video_controls`'s existing pattern: (1) the v2.15 layout row (now `id="playback-calendar-timeline"`) is shown for Playback/hidden for Live as a whole, replacing the narrower `if (!isPlayback) { #timeline.style.display='none' }` special case, which only ever hid `#timeline` itself and left the row's own visibility merely implicit. (2) `#video_source_group` ("Video Source (selected channel)") now also hides during Playback and shows for Live — nothing gated it on Play Type before, so it stayed visible during Playback even though profile selection doesn't apply to an already-recorded segment; reported directly by the user with a screenshot. See `docs/window-ui/DESIGN.md` v1.32-v1.34. |
| 2.18 | 2026-09-01 | Youngho Kim | FR-7.7 fix, described in that section above. |
| 2.19 | 2026-09-01 | Youngho Kim | Added FR-7.7.1: `#iso_date_time_checkbox` wired to `player.useIsoTimeFormat`, fixing a real camera playback seek bug — removed from § Known dead controls accordingly. Reported directly by the user via a live console trace (`[RTSPOverWebSocket] seeking() rangeClock -> ...`, added at the user's request in `@melchi45/rtsp-over-websocket`'s `seeking()` to diagnose an Event Timeline drag-seek always landing on the same wrong position). See DESIGN.md's "Deviations from legacy behavior". |
| 2.20 | 2026-09-01 | Youngho Kim | FR-7.7: removed the `[FR-14] event_timeline_custom_time_hit -> ...` console log `updateTimestampReadout()` emitted on every move (added v2.18) — it did its job diagnosing FR-7.7.1's seek bug above; the underlying `@melchi45/rtsp-over-websocket` fix (see MEMORY.md) is what actually fixed the reported behavior, and the log firing many times a second during ordinary playback was pure noise once that landed. Removed directly at the user's request. |
| 2.21 | 2026-09-01 | Youngho Kim | FR-6.9 v1.27: Stop during Playback no longer silently fails to tear down the `<video>`/MSE state (real regression, `player.startTime = null` throwing and aborting the RTSP client's own connection callback before it reached the video-cleanup step) — `startTime`/`endTime` reset now gated on `playType === PLAYBACK` and wrapped in `try`/`catch`. Root-caused via a live console trace the user asked to have added across the whole RTSP-close call chain in `@melchi45/rtsp-over-websocket`. See DESIGN.md and MEMORY.md. |
| 2.22 | 2026-09-01 | Youngho Kim | FR-6.9 v1.28: Stop during Playback now resumes-from-stop-point on the next Play — `startTime` is set from `#timestamp_date`/`#timestamp_time`'s last value (the actual last-played position) instead of unconditionally `null`, read before those elements are removed. `endTime` stays always-`null`. Requested directly by the user. |
| 2.23 | 2026-09-01 | Youngho Kim | FR-7.5: `#speed` now also updates in the reverse direction — a device-corrected RTSP `Scale` (the device rejects/clamps the requested speed and reports back what it actually applied) is reflected in the dropdown via a new `changespeed` player event, `onchangespeed()`. Root cause and fix live entirely in `@melchi45/rtsp-over-websocket` (`Scale` response-header parsing plus a `resolvePlaySpeedEntry()`-based self-correction, no re-send); this repo only adds the listener. Reported directly by the user with a real RTSP transcript. See MEMORY.md. |
| 2.24 | 2026-09-01 | Youngho Kim | FR-7.6: `onDoubleClick` (line 368) now prefers the double-clicked item's own real `start`/`end` over the pixel-derived `time` whenever the double-click actually landed on an item — extracted the shared `applyItemToSelectedTime()` from `onSelect`'s body so `onDoubleClick` can also apply it (bypassing `onSelect`'s own `readyState === PLAYING` skip, which otherwise left Selected Time/`startTime`/`endTime` on a stale range during a double-click seek). Root cause was two-fold: `docs/event-timeline-component/SRS.md` FR-8 v2.14's pixel-ratio bug in the widget itself (fixed there), and this module's `onSelect`/`onDoubleClick` never coordinating when a double-click landed directly on an item. Reported directly by the user with a console trace: double-clicking a 4-minute event during active playback left `startTime`/`endTime` unchanged and seeked to neither the old range nor the double-clicked event. See `docs/event-timeline-component/DESIGN.md` v2.10/SRS.md v2.14. |
| 2.25 | 2026-09-01 | Youngho Kim | Added FR-6.11: `#forward`/`#backward` wired to the player's already-implemented `.forward()`/`.backward()` frame-stepping — removed from § Known dead controls accordingly. Reported directly by the user (Pause worked, but Forward/Backward never did anything); code review found the real methods already existed in `@melchi45/rtsp-over-websocket`, just never called from either `src/shared/` or `src/shared-v2/`. Per the user's explicit request, works independent of Pause/Resume, and Play after a subsequent Stop resumes from the stepped-to position via FR-6.9's existing v1.28 logic. See DESIGN.md's "Deviations from legacy behavior". |
| 2.26 | 2026-09-02 | Youngho Kim | FR-4.5/FR-7.8.1: `fetchDeviceLanguage()` no longer fires directly from `on_change_use_sunapi_client()`, synchronously alongside `initSunapiManager()` — moved into `initSunapiManager()`'s own `attributes.cgi` success handler instead, so `getDeviceInfo()`'s `system.cgi` request only fires once `attributes.cgi` has actually settled. Firing both concurrently hit the same vendored `@melchi45/rtsp-over-websocket` digest-auth race already documented at FR-7.8.4 (shared, unscoped `authCount` — whichever 401 is processed second gives up instead of retrying with credentials), reported directly by the user against a real device as both `attributes.cgi` and `system.cgi?msubmenu=deviceinfo` coming back `401` together. See DESIGN.md v1.43. |
| 2.27 | 2026-09-02 | Youngho Kim | FR-7.5: `#speed`'s `<option value="1">1x</option>` now carries `selected` — with none marked `selected`, the native `<select>` defaulted to `0.25x` (first in DOM order), silently disagreeing with `RTSPOverWebSocket.ts`'s own internal `_playSpeed` default (`1`). Since v2.23's self-correction only updates `#speed` on a mismatch between the device's echoed `Scale` and `_playSpeed`, a fresh page load or new playback open (device echoes `Scale: 1`, matching `_playSpeed`'s already-`1` default) never triggered it, leaving `#speed` stuck on `0.25x` indefinitely despite `1x` actually playing. Reported directly by the user with a real RTSP transcript, after the v2.23 path was traced end-to-end and confirmed working — isolating the bug to this HTML default. See DESIGN.md v1.44. |
| 2.28 | 2026-09-02 | Youngho Kim | FR-7.8.6: `resetPlaybackSearchStateForChannelChange()`'s `state.getSelectedPlayer().stop()` call is now individually `try`/`catch`-guarded — it throws 0x1000 ("player object is not exist") whenever Play was never clicked yet for the current device, which this function's own outer `try`/`catch` previously caught, silently skipping every step after it, including the Calendar's `getCalendarSearch()` re-fetch for the new channel. Reported directly by the user: `recording.cgi`'s `msubmenu=calendarsearch` request never fired after a channel change. |
| 2.29 | 2026-09-02 | Youngho Kim | FR-7.7.1 retired: `#iso_date_time_checkbox`, `onchangeisodatetime()`, and the underlying `player.useIsoTimeFormat` property are removed — a review requested by the user of every `_useIso`-gated branch in `@melchi45/rtsp-over-websocket` found checking the box could produce a camera URL with no start/end embedded (a dead `TODO: camera iso time style generate` stub), and its only real nvr-side effect (millisecond-fraction inclusion) had no known reason to be configurable. That package now always behaves the way `useIsoTimeFormat: true` used to. See DESIGN.md's closing entry and `@melchi45/rtsp-over-websocket`'s own `MEMORY.md`. |
| 2.30 | 2026-09-02 | Youngho Kim | FR-4.6.1/FR-4.6 retired/updated: `#universaltime_checkbox` ("Coordinate UTC Time"), `set_use_universal_time()`, and the underlying player `.coordinatedUniversalTime` property are removed — directly requested by the user as a follow-up to v2.29's `_useIso` removal. `@melchi45/rtsp-over-websocket`'s `startTime`/`endTime`/`seekingTime` setters now normalize any input to true UTC unconditionally, so `playback.ts`'s camera/nvr write branches collapse to always `.toISOString()`, `onSelectedTimeChange` writes a naive (no `'Z'`) string instead of a wrongly-UTC-labeled one, and Selected Time's UI display fields are computed independently from the source `item.start`/`item.end` rather than read back from the player. `updateTimestampReadout()` (FR-7.7 v2.18) takes an explicit `isUtcDigits` parameter per caller instead of reading the removed checkbox. See DESIGN.md's closing entry and both repos' own `MEMORY.md`. |
| 2.31 | 2026-09-02 | Youngho Kim | FR-6.11/FR-6.10: fixed `#forward`/`#backward` crashing (`Cannot read properties of null (reading 'forward')`) when a step click landed while `@melchi45/rtsp-over-websocket`'s `MediaRouter.player` was momentarily `null` from an independent RTP-packet-loss teardown (`onWaiting()`, gated on `supportCovertAndOff`) — root-caused in that package (see its own `MEMORY.md`/`docs/player/03-mediaSession-core-video.md`), fixed there with a `player !== null` guard plus a new `playerClosed` field on the `0x0107` error/`'waiting'` event. FR-6.10's `onWaiting()` (`videoControl.ts`, previously debug-log-only) now disables `#forward`/`#backward` when `waiting.detail.media === 'video' && waiting.detail.playerClosed === true`; no matching re-enable needed since the next `'statechange'` PLAYING event (FR-6.9) already does that. Reported directly by the user with a live console trace, which also surfaced (and was traced to a separate, unrelated cause) Pause/Resume buttons flipping mid-crash. See MEMORY.md. |
| 2.32 | 2026-09-02 | Youngho Kim | FR-6.11/FR-6.10 follow-up: `#forward`/`#backward` are now disabled immediately after a successful click and re-enabled on the next `'statechange'` STEP event (this step actually completed) or PLAYING event (covers v2.31's stalled-step/player-teardown path) — found live via a console trace showing dozens of overlapping `forward()` calls per second (a focused button's held-key auto-repeat, or rapid re-clicking), which `MediaRouter.ts`'s single shared step state machine (not per-direction) doesn't queue, so an overlapping click can stomp which direction an in-flight step resolves as. Disable only happens after a successful call (not a thrown error, e.g. wrong `playType`) so a rejected click never leaves the buttons stuck disabled with nothing to re-enable them. Reported directly by the user with a live console trace showing the resulting request flood. See MEMORY.md. |
| 2.33 | 2026-09-02 | Youngho Kim | FR-6.11/FR-6.10 follow-up to v2.31/v2.32: fixed a second, distinct null-player crash the prior two fixes didn't fully close — a step's own auto-pause ack (PAUSED `'statechange'`) can arrive and re-enable `#forward`/`#backward` (needed for the legitimate manual-pause-then-step case) *while* a separate, still-in-flight buffer-refill re-seek (triggered by an *earlier* step exhausting its local frame buffer) has `MediaRouter.player` still `null` — a race no amount of `'statechange'`-only gating can close, since there's no ordering guarantee between the two. `@melchi45/rtsp-over-websocket` now sources a dedicated `'playerstatechange'` DOM event (`{ available: boolean }`) directly from `MediaRouter.ts`'s `player` getter/setter itself, covering every null <-> non-null transition uniformly (not just `onWaiting()`'s covert-mode teardown, which is all v2.31's `playerClosed` field covered). `videoControl.ts` now tracks this as `playerAvailable` and routes every place that would enable the step buttons (`onstatechange()`'s PLAYING/PAUSED/STEP cases, via a new shared `updateStepButtonsEnabled()`) through it, so none of them can re-enable while a player-unavailable window is still open. Reported directly by the user with a fresh live console trace (a `backward()` crash) after v2.32 shipped, who also asked directly whether the null window could be eliminated entirely — answered as: not eliminable at the object level (a new decoder can only be constructed once new stream data confirms its parameters), but now made fully race-free at the UI level. See MEMORY.md and `@melchi45/rtsp-over-websocket`'s own `MEMORY.md`. |
| 2.34 | 2026-09-02 | Youngho Kim | FR-6.11/FR-6.10 follow-up to v2.33: `#forward`/`#backward` could still get stuck `disabled` after v2.33's fix — reported directly by the user: "video is visibly playing again but the buttons never re-enabled." `ontimestamp()`'s (`playback.ts`) `'playback'` case now calls a new `onPlayerFrameRendered(playType)` (`videoControl.ts`) on every rendered frame, which forces `playerAvailable` back to `true` and re-runs `updateStepButtonsEnabled()` — a frame actually being rendered is direct proof a live player exists, independent of whether `'playerstatechange'`/`'statechange'` fired and were processed in the expected order. This is a self-correcting fallback layered on top of v2.33's mechanism, not a replacement for it — `onPlayerStateChange()` still does the prompt disabling. |
| 2.35 | 2026-09-02 | Youngho Kim | FR-7.6/FR-7.8.2: reverted v1.19/v1.25/v2.12's channel filtering — `resolveEventLabel()` now matches purely by Rule number (no `EventSources[].Channel` check), `updateTimeline()` no longer filters `Results[]` by channel at all (the `eventAppliesToChannel()` helper is removed), and FR-7.8.2's Rule dropdown (`populateRuleSelect()`) lists every configured Rule regardless of channel. Reported directly by the user with a real device's `eventrules.cgi?msubmenu=dynamicrules` response (9 Rules across CH1/CH2) and a live screenshot: Channel 2's `Rule5`/`Rule6`/`Rule8`/`Rule9` (TD/Diff/MD) appearing while Channel 1 was selected/queried is not a cross-channel leak to hide — it's real Timeline data for a dual-sensor camera whose channels share one physical recording timeline, and both the Rule dropdown and the rendered results should show it. See MEMORY.md for the full reversal narrative. |
| 2.36 | 2026-09-03 | Youngho Kim | Added NFR-1 (Mobile layout) below, requested directly by the user. CSS-only (`css/window.css`/`css/table.css`, `src/component/event-timeline/event-timeline.css`) — no control, id, or module behavior changed, so no other FR needed updating. See `docs/window-ui/DESIGN.md`'s new "Mobile layout" section for the full rule list. |
| 2.37 | 2026-09-03 | Youngho Kim | FR-5.3 updated: the click-vs-`change`-event gap is now fixed here (no longer "preserved as-is") — reported directly by the user (a profile picked in Video Source wasn't taking effect on the player). See `docs/window-ui/DESIGN.md`'s new "Deviations from legacy behavior" entry (v1.57) for the full rationale; `docs/control-panel-data-binding.md` §4 is unchanged and still describes `src/shared/`'s own untouched gap. |
| 2.38 | 2026-09-03 | Youngho Kim | FR-5.1/FR-5.3 updated: `#profile` becomes a real `<select>` of the channel's profile Names once any exist, mirroring `#channel`'s own input-vs-select swap — requested directly by the user. See `docs/window-ui/DESIGN.md`'s new "Deviations from legacy behavior" entry (v1.58). |
| 2.39 | 2026-09-03 | Youngho Kim | FR-6.10: an RTSP 503 `error` event (`errorCode` `0x0201`/513 decimal from `@melchi45/rtsp-over-websocket`'s `RtspClient.ts`) now also surfaces via the `popup()` modal, not just the Debug Information panel — requested directly by the user after hitting it live (every Overlapped Playback ID slot already in use). Same markup as every other player-error popup already in this file. Other `error` events are unaffected. See `docs/window-ui/DESIGN.md`. |
| 2.40 | 2026-09-04 | Youngho Kim | Added FR-12.5: a fourth disclosure panel, `#onvif_disclosure` ("ONVIF Information"), structurally identical to Debug Information. `onmeta()` (`videoControl.ts`) drops its stray `console.log` and now routes to `changeonvif()` instead of `changedebug()`, so ONVIF metadata gets its own panel instead of the general Debug Information log. Requested directly by the user. See `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" (v1.60). |
| 2.41 | 2026-09-04 | Youngho Kim | FR-12.5 revised and FR-12.6 added, requested directly by the user immediately after v2.40: `onmeta()` now reads `evt.detail.xml` (the actual populated field on this page) instead of `evt.detail.json` (always `undefined` here — no `fast-xml-parser` CDN script is loaded), and a new "Beautify" On/Off switch (`#onvif_beautify_toggle`, `mountSwitch()`) pretty-prints that XML via a new `beautifyXml()` helper before appending, when on (default). `#onvif_info` also gained proper log-panel sizing in `css/window.css` (added to the shared `#debug, #result, #rtsp` rule), replacing bare `<textarea>` attribute sizing. See `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" (v1.61). |
| 2.42 | 2026-09-04 | Youngho Kim | FR-2.6 rewritten and NFR-1 revised, requested directly by the user: `#container`/`#left_panel`/`#right_panel`/`#drag` now use a continuous, aspect-ratio-driven row/column split (`src/shared-v2/`-only), superseding the old fixed 30/70 desktop split + separate `<=768px` stacked-breakpoint override for those four elements specifically — `src/shared/` keeps the original behavior for both. See `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" and "Deviations from legacy behavior" (v1.62). |
| 2.43 | 2026-09-04 | Youngho Kim | FR-2.6 extended, requested directly by the user: `<rtsp-over-websocket>` no longer stretches to fill `#left_panel` — it now sizes to its own aspect ratio and is positioned within the panel (centered row / top-anchored column). See `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" (v1.63). |
| 2.44 | 2026-09-04 | Youngho Kim | FR-2.6/NFR-1 updated for the `src/shared-v2/`-only `#left_panel`/`#right_panel` → `#video-panel`/`#control-panel` rename, requested directly by the user. `src/shared/` keeps the original ids. See `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" (v1.64). |
| 2.45 | 2026-09-04 | Youngho Kim | FR-2.6 fixed and split into explicit row/column sub-bullets: column mode no longer has a user-adjustable ratio (`#drag` hidden) — `#video-panel` MUST be sized to exactly the video's own height so `#control-panel` sits flush against it, with `#container` itself as the scroll fallback if the video's height exceeds the viewport. Reported directly by the user with two screenshots (a gap, and a double-scrollbar case). See `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" (v1.65). |
| 2.46 | 2026-09-08 | Youngho Kim | Added FR-6.12: a new `#audio_encoder_mode` select next to `#renderer_type`, writing the player's new `.audioEncoderMode` property (`'auto'`/`'wasm'`/`'webcodecs'` — `@melchi45/rtsp-over-websocket`'s new G.711/G.726-to-AAC transcoder selection, see that package's `docs/player/05-video-player-rendering.md` and `01-elements-interface-exceptions.md`), defaulted to `'auto'` at setup to match the HTML's pre-selected option — same shape as FR-6.8. `src/shared-v2/` only (`src/shared/` has no equivalent control); requires `@melchi45/rtsp-over-websocket` built with this property (not yet published to the registry at the time this was added — see this repo's own `MEMORY.md`). Requested directly by the user, immediately after that player-side feature was added. See `docs/window-ui/DESIGN.md`'s "FR-6.12: Audio Transcode Type" and `MEMORY.md`. |
| 2.47 | 2026-09-09 | Youngho Kim | Added FR-12.7: every log panel append (`changedebug()`/`changertsp()`/`changeonvif()`/`onError()`) is bounded by `appendLogPanelLine()` at `LOG_PANEL_MAX_CHARS` (100,000 chars), trimmed from the front at a line boundary. FR-12.2/12.3/12.4 wording corrected: the `maxlength`/`input`-listener truncation only ever applied to typed input, never to appended lines. Real leak, reported directly by the user (~9GB browser footprint over a long Live session); `#onvif_info`'s per-frame `meta` feed was the dominant source. See DESIGN.md v1.68. |
| 2.48 | 2026-09-10 | Youngho Kim | FR-7.6 (`onSelectedTimeChange`) fixed: reported directly by the user — editing Selected Time while PLAYING (typing a new Start/End Date/Time, or toggling `#selected_has_end_time`) updated `player.startTime`/`endTime` but never reached the device, because those setters (`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket.ts`) only write internal fields; `generateRTSPURL()` is exclusively triggered from the `seekingTime` setter (via `seeking()`), the same mechanism `onDoubleClick`/`onCustomTimeSeek` already rely on. `onSelectedTimeChange` now also sets `player.seekingTime = player.currentTimestamp` whenever `readyState === PLAYING`, for all five Selected Time fields alike (not just the End Time checkbox) — re-seeking to the *current* position rather than the (possibly just-edited) Start Time, so playback doesn't jump back to the start merely because End Time changed. `generateRTSPURL()`'s `strEnd`/`end=` reads `this.endTime` directly regardless of `seekingTime` (both camera and NVR branches), so the newly-set end time reaches the regenerated URL even though the seek target itself is the unchanged current position. See `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.49 | 2026-09-10 | Youngho Kim | FR-4.6, requested directly by the user in 5 numbered steps: (1) `#use_gmt` is relabeled "GMT:" and restyled as a `mountSwitch()` segmented Off\|On switch (`#use_gmt_toggle`), matching `#sunapi_toggle`'s existing style exactly — `docs/switch-component/`'s progressive-enhancement design means every existing `document.getElementById('use_gmt').checked`/`.disabled` call site (`changeusegmt()`, `onchangetimezone()`, the SUNAPI dateInfo branch) keeps working unchanged. (2) On page load, `#use_gmt` now explicitly documented as starting unchecked (already true from the markup) and `#timezone` starts disabled with its value forced to `'0'` (`setupDevice()`) instead of implicitly defaulting to the first `<option>` (GMT-12:00). (3)/(4)/(5) The SUNAPI-connected `TimeZoneIndex`-driven auto-detect path (`initSunapiManager()`'s `getDateInfo()` handling, which already sets `#use_gmt` to ON and populates `player.GMT`/`#timezone`) is unchanged, confirmed still correct. See `docs/window-ui/DESIGN.md`'s corresponding entry for the `onchangetimezone()` force-check correction found while touching this same area. |
| 2.50 | 2026-09-10 | Youngho Kim | FR-4.6 real bug fix, reported directly by the user with an exact repro and console trace: toggling GMT On -> Off -> On (SUNAPI already On) threw `RTSPOverWebSocketError` ("invalid input parameter type ... range of value -12 ~ 13") from `set GMT()` at `changeusegmt()`'s own line. `changeusegmt()`/`changetimezone()` passed `#timezone`'s raw `<select>` `.value` (always a `string`) straight to `player.GMT` — `@melchi45/rtsp-over-websocket`'s `set GMT()` used to silently accept a string (its `<`/`>` range check coerced it), but a recent tightening of that setter (rejecting any non-`number` up front, see that repo's own comment on the setter) turned this latent type mismatch into a hard throw on every manual GMT-On toggle (caught internally by `changeusegmt()`'s own `try`/`catch` and only `console.error`-logged, so it appeared intermittently rather than as a visible page error — the auto-detect path at FR-4.6's dateInfo branch was never affected, since it already assigns a real `number` there). Both call sites now wrap the `.value` read in `parseFloat()`, matching this file's own existing GMT-string-parsing convention. The identical latent bug exists byte-for-byte in `src/shared/window.ts`'s `changeusegmt()`/`changetimezone()` (untouched — out of scope of this `src/shared-v2/`-only fix). |
| 2.51 | 2026-09-10 | Youngho Kim | FR-7.1/FR-7.8 real bug fix, reported directly by the user: turning SUNAPI Off while Play Type was already Playback silently re-connected SUNAPI and re-checked the switch. Root cause: `updatePlaybackSunapiUIVisibility()`'s `showManual` was `isPlayback && !showCalendar` — with SUNAPI just turned Off, `showCalendar` (`isPlayback && isSunapiOn`) went `false`, making `showManual` `true`, which fired `updateManualPlaybackPanelVisibility(true)`'s default "1 day ending now" search; `runManualTimelineSearch()`'s own FR-7.1 "self-initializing a SUNAPI session if needed" convenience then re-called `initSunapiManager()` (since `on_change_use_sunapi_client()`'s Off branch had just nulled `player.sunapiClient`), whose success handler re-checks `#use_sunapi_client_checkbox`. Asked the user which behavior they wanted (preserve the auto-reconnect-on-fresh-entry convenience but suppress it specifically for an explicit Off, vs. simply require SUNAPI On for any Playback search UI) — chose the latter for simplicity. `showManual` now also requires `isSunapiOn`; combined with `showCalendar`'s own identical requirement, Playback search (`#playback_control`/`#playback_control_calendar`) and `#timeline`'s wrapper (`#playback-calendar-timeline`) are now ALL hidden whenever SUNAPI is Off, regardless of Play Type — retiring FR-7.1's self-init convenience in practice (the panel it was attached to is never shown without SUNAPI already On any more). Verified with a Playwright script simulating SUNAPI On -> Playback -> SUNAPI Off (no real device needed, `player.sunapiClient` set to a dummy object directly): before the fix this reproduced the re-check; after, `#use_sunapi_client_checkbox` stays unchecked, both search panels and `#timeline`'s wrapper hide, and no SUNAPI-ish request fires. See `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.52 | 2026-09-10 | Youngho Kim | Added FR-8.6, requested directly by the user against `src/shared-v2/` right after the identical fix landed in `src/shared/window.ts` (that file's own `MEMORY.md`/`docs/architecture.md` entries) — same day, same shape: `#talk`/`#unmute`/`#mute` restyled to match `#sunapi_toggle`'s segmented-pill look (`#talk_toggle` checkbox target, `#mute_toggle` button-group target), and `#talk` — previously a "Known dead control", removed from that table below — wired to the player's real `talk(flag)` method via new `changetalk()` in `audio.ts`. Not a `src/shared/`-vs-`src/shared-v2/` deviation — both trees now wire `#talk` identically. Verified with a Playwright script (`player.talk` stubbed, `isplay` overridden via `Object.defineProperty` since it's getter-only) confirming `changetalk()` calls `talk(true)`/`talk(false)` on toggle, and a screenshot matching `src/shared/`'s own rendering pixel-for-pixel in layout. See `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.53 | 2026-09-10 | Youngho Kim | FR-8.1/FR-8.4/FR-8.5/FR-8.6 real bug fix, reported directly by the user: clicking Mute/Unmute appeared to trigger a full RTSP reconnect (a real device RTSP log was pasted: TEARDOWN of the old `Session`, then a fresh `OPTIONS`(`CSeq: 1`)/`DESCRIBE`/`SETUP`×3/`PLAY` with a brand-new `Session` id). Traced through `@melchi45/rtsp-over-websocket`'s full call chain for both commands: `mute()`/`unmute()` (`cmd: 'audioIn'`) route to `MediaRouter.ts`'s `controlAudioPlayer()` — purely local (a `mute` flag plus, for canvas-type players, creating/destroying the local `AudioPlayerAAC`/`AudioPlayerGxx` decoder) — no `RtspClient`/network involvement at all. `talk()` (`cmd: 'audioOut'`) instead routes to `StreamPlayer.ts`'s `controlAudioOut()` → `open(null, audioOutStatus)`, whose `info === null` branch unconditionally does `close()` then `startStreaming()` once Teardown/Options is reached — exactly the pasted log's shape. Root cause of the user's confusion: `onchangemute()` was tying `#talk`'s `disabled` state to mute/unmute status, an unrelated coupling — the user provided the correct full lifecycle instead: page load — `#unmute`/`#mute` disabled, default Muted; connect+Play — enabled, still Muted (Unmute plays incoming RTP audio locally, no reconnect); Talk — disabled at page load, enabled only once Live mode is `PLAYING`, disabled for Playback (where turning it on would be the real, expected RTSP reconnect for 2-way audio). Implemented: `onstatechange()`'s `PLAYING` case (`videoControl.ts`) now sets `#talk.disabled = playType !== LIVE` directly; `onchangemute()` (`audio.ts`) no longer touches `#talk` at all; `setupAudio()` now calls `muteSwitch.setValue('muted')` right after mounting, matching `MediaRouter.ts`'s own `_mute = true` default (previously showed "Unmute" active by default, a real mismatch — `mountSwitch()`'s button-group default is simply "first option," unaware of this field). Verified with Playwright (`waitUntil: 'networkidle'`, since an earlier attempt with `waitUntil: 'load'` read state before `setupAudio()` had actually run and looked like the fix hadn't taken effect) — default state now correctly shows "Mute" active. `src/shared/window.ts` intentionally left unchanged, per the user's explicit instruction earlier this session not to touch that tree. |
| 2.54 | 2026-09-10 | Youngho Kim | FR-8.6, requested directly by the user against `src/shared-v2/` only (explicitly confirmed, not `src/shared/`): `#talk_toggle` restyled from the Off\|On text pill to a single microphone icon whose color alone shows state — gray (`var(--text-muted)`) when Off, accent-blue when On, with a circular hover background as the "this is clickable" cue. A first attempt kept the existing `'segmented'` variant and gave both pill options `icon: 'mic'` (`docs/switch-component/SRS.md` FR-13) — the user corrected this live: two mic-icon segments read as "two microphones," not the one-icon-that-changes-color they'd asked for. Landed as FR-14's new `'icon-toggle'` variant instead (`docs/switch-component/`), a single icon element recolored via the checkbox's own `:checked` state — `audio.ts`'s `mountSwitch()` call for `#talk_toggle` now passes `variant: 'icon-toggle'` (still 2 `options` entries, both `icon: 'mic'`, per FR-14's "checked option's icon wins" rule — value/label bookkeeping only, same as before). Verified visually via Playwright screenshots: default (gray, unchecked), hover (circular highlight), and forced-checked (accent blue). |
| 2.55 | 2026-09-10 | Youngho Kim | Added FR-8.7: SIP call support for SIP-capable devices, requested directly by the user with a full spec (Talk icon replacement, 0.5s status polling, Call/Ringing/Refuse/Disconnect flow), refined via `AskUserQuestion` (distinct icons over a single recolored one; poll always while SUNAPI is connected, not just during an active call; TestCallState Success/Failure also surfaced as a toast; the mock server extended to cover this). Companion `@melchi45/rtsp-over-websocket` change: `SunapiManager` gained `EventTarget`, SIP capability detection in `init()`, 500ms status polling, and `startSipCall()`/`stopSipCall()` (see that repo's own `docs/player/02-network.md`). `src/shared/window.ts` untouched, per this session's scope constraint. Verified with `tests/window-ui-equivalence/sip-call.spec.ts` against an extended `tools/mock-sunapi-server/` fixture (both `npx tsc -b` in `rtsp-over-websocket` and `npx tsc -p src/shared-v2/tsconfig.window.json` type-check clean). See `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.56 | 2026-09-11 | Youngho Kim | FR-8.7 real bug fix, reported directly by the user against a real SIP-capable device as "`/stw-cgi/network.cgi?msubmenu=sipcall&action=check` 처리가 안되고 있습니다": `action=check` was never being sent at all when connecting via the native-TLS-proxy checkbox (FR-4.8). Root cause: `SunapiManager.detectSipSupport()` was private, callable only from `init()`'s own internal `attributes.cgi` success handler, but `NativeSunapiClient.initDevice()` (used instead of `init()` whenever the native-proxy checkbox is on) issues its own `attributes.cgi` GET and never had any way to reach it — confirmed live via the browser console: `attributes.cgi`'s XML correctly reported `Network/Support/SIP` as `True`, but the SUNAPI request sequence went straight from `attributes.cgi` to `getclientip`/`deviceinfo`/`videosource`/etc. with no `sipcall` request ever appearing, and (after a first, insufficient fix below) no error either. A first fix attempt changed `startSipCallPolling()`'s `.catch()` from the gated `debugLog.debug(...)` (silent unless a consumer opts into `debug: { network: true, level: 'debug' }`) to an unconditional `console.error(...)`, matching this codebase's convention for real request failures — correct on its own terms (the poll's failure path really was silent) but not the actual bug here, since the poll was never starting in the first place. Actual fix: made `detectSipSupport()` public and added an explicit `state.getSunapiManager().detectSipSupport(attributes)` call in `initSunapiManager()` right before the existing `applySipSupport()` read, using the same already-resolved `attributes` value on both the `init()` and native-proxy paths. See `@melchi45/rtsp-over-websocket`'s own `docs/player/02-network.md`/`MEMORY.md` for the full investigation and `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.57 | 2026-09-15 | Youngho Kim | Added FR-8.8: Temperature context-menu group capability wiring (`device.ts` reads `attributes.cgi`'s per-channel `Eventsource/Support/BoxTemperatureDetection` and sets `player.temperatureDetection`) — the actual context-menu group/overlay lives in `@melchi45/rtsp-over-websocket` (REQ-PLY-119/120). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.58 | 2026-09-15 | Youngho Kim | Added FR-8.9: Temperature Difference row capability + rule-catalog wiring (`device.ts` reads `attributes.cgi`'s per-channel `Eventsource/Support/TemperatureDifference`, sets `player.temperatureDifference`, and fetches `SunapiManager.getTemperatureDifferenceRules(channelIndex)` in the background once detected) — the actual "Difference" row/banner lives in `@melchi45/rtsp-over-websocket` (REQ-PLY-122/123). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.59 | 2026-09-15 | Youngho Kim | Added FR-8.10: Early Fire Detection group capability wiring, requested directly by the user. `device.ts` reads `attributes.cgi`'s per-channel `Eventsource/Support/EarlyFireDetection` (same group/category shape confirmed live for FR-8.8/8.9) and sets `player.earlyFireDetection`. Unlike FR-8.8/8.9's rule catalog (fetched eagerly once the capability is detected), Early Fire Detection's rule catalog is only fetched once the player's own "Early Fire Detection" Show/Hide toggle is turned on — new `earlyFireDetection.ts` module (wired from `playerEvents.ts`, same pattern as `sipCall.ts`) listens for the player's `earlyfiredetectionshow` event, calls `state.getSunapiManager()`'s new `getEarlyFireDetectionConfig()`/`getEarlyFireDetectionOptions()`, starts/stops its 1s `action=check` poll (`startEarlyFireDetectionPolling()`), and forwards results back via `earlyFireDetectionRules`/`earlyFireDetectionReadings` properties. The actual context-menu group ("Onvif Event" replacing the flat "ONVIF Event" row, with "Smoke"/"Early Fire Detection" rows) and overlay rendering live in `@melchi45/rtsp-over-websocket` (REQ-PLY-121/124). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.60 | 2026-09-15 | Youngho Kim | FR-8.10 real bug fix, reported directly by the user: the `action=check` poll kept firing after playback stopped. Root cause: the poll runs on this page's own `state.getSunapiManager()` instance, whose lifecycle is the *SUNAPI connection*, not the RTSP stream `player.stop()` covers — turning `#use_sunapi_client_checkbox` off, or reconnecting via `changehostname`/`changeport`/`changehttptype`/`changechannel`/the checkbox's own On branch, never called `player.stop()` at all, so a poll started for a previous connection just kept running. Fixed by calling the player's new `stopEarlyFireDetection()` method (companion `@melchi45/rtsp-over-websocket` change, REQ-PLY-126) directly from `on_change_use_sunapi_client()`'s Off branch and from `initSunapiManager()` itself (covering every reconnect path in one place, since they all funnel through it). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.61 | 2026-09-15 | Youngho Kim | Added FR-8.11: Box Temperature Detection ROI overlay + "Onvif Event" consolidation capability wiring, requested directly by the user with a real device capture as proof. `device.ts` fetches `SunapiManager.getBoxTemperatureDetectionConfig(channelIndex)` (gated on `player.temperatureDetection`, same eager shape as FR-8.9) and sets the new `player.temperatureRoiEnable`/`player.temperatureRois` — a live `eventsources.cgi`-sourced `Enable` flag, unlike every prior capability flag here, which all read `attributes.cgi` synchronously. The actual "Temperature" row/ROI overlay (colored red/green/neutral-gray by a new `tns1:RuleEngine/Radiometry/TemperatureAlarm` ONVIF event parser) and the Coordinate/Difference/Temperature rows' consolidation out of their own standalone "Temperature" group into "Onvif Event" both live in `@melchi45/rtsp-over-websocket` (REQ-PLY-134/135). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.62 | 2026-09-15 | Youngho Kim | Added FR-8.12: "Motion Detection" row capability + ROI-catalog wiring, requested directly by the user with real `attributes.cgi`/`eventsources.cgi` captures as proof, revising FR-8.10's sibling REQ-PLY-131 (originally uncapability-gated) to require `attributes.cgi`'s per-channel `Eventsource/Support/VA.MotionDetection`. `device.ts` sets `player.motionDetection` from that flag and, when true, eagerly fetches the new `SunapiManager.getMotionDetectionConfig(channelIndex)` (`eventsources.cgi?msubmenu=videoanalysis2`, filtered to the `DetectionType: "MotionDetection"` entry) and sets `player.motionDetectionRois` — same eager, no-live-Enable-flag shape as FR-8.9 (unlike FR-8.11's `Enable` gate, this endpoint's response carries none). The actual ROI-box rendering + per-box blink (replacing REQ-PLY-131's original whole-video border blink) lives in `@melchi45/rtsp-over-websocket` (REQ-PLY-136). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.63 | 2026-09-16 | Youngho Kim | Added FR-8.13: Motion Detection ROI shape-type wiring, requested directly by the user with the exact `attributes.cgi` attribute given, as a same-day follow-up after `@melchi45/rtsp-over-websocket`'s own REQ-PLY-137 ROI rendering fix shipped. `device.ts` reads `attributes.cgi`'s **device-wide** (not per-channel) `Eventsource/Support/ROIType` and sets the new `player.motionDetectionRoiType` (`'Polygon'`/`'Rectangle'`, defaulting to `'Rectangle'` when the attribute is anything else or absent). The actual Rectangle-vs-Polygon rendering branch (a Rectangle-type ROI's two-point `Coordinates` drawn as a plain rectangle instead of an invalid 2-point `clip-path` polygon) lives entirely in `@melchi45/rtsp-over-websocket` (REQ-PLY-138). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.64 | 2026-09-16 | Youngho Kim | Added FR-12.8: sticky-scroll pause/resume + search bar for all four log panels, requested directly by the user. New component `src/component/textarea-search/` (`mountTextareaSearch()`) — see `docs/textarea-search-component/` for its own MRD/PRD/SRS/DESIGN/TC. `src/shared-v2/`-only per explicit user decision. See `docs/window-ui/DESIGN.md`'s corresponding entry. |
| 2.65 | 2026-09-16 | Youngho Kim | FR-12.8 follow-up, requested directly by the user: Escape-to-clear, a case-sensitive toggle, a match gutter (every matching line, not just the current one), and content-change sync (`notifyContentChanged()`) so an active search doesn't go stale against newly-appended log lines. All in `docs/textarea-search-component/`'s own FR-14..FR-18 — no `window-ui` SRS changes beyond this entry, since the component's own public surface (`mountTextareaSearch()`'s call sites in `debugPanels.ts`) is unchanged. |
| 2.66 | 2026-09-16 | Youngho Kim | Two real bugs in FR-12.8, reported directly by the user against the shipped build, both fixed in `docs/textarea-search-component/`'s own FR-19/FR-20/FR-21 — no `window-ui` SRS changes beyond this entry. (1) Typing could still disturb the target/steal focus (the v2.65-adjacent fix had been incomplete) — redesigned as deferred reveal + a new Search button. (2) `helpers.ts`'s `appendLogPanelLine()` now preserves scrollTop/selection around its own `.value =` assignment while paused, independent of `scrollbottom()`'s own gating. See `docs/textarea-search-component/DESIGN.md` and `MEMORY.md`. |
| 2.67 | 2026-09-16 | Youngho Kim | User asked to remove the log panels' 100,000-character total cap and solve the resulting day-long-session memory concern another way. Two new sibling components, both `src/shared-v2/`-only, no `window-ui` SRS changes beyond this entry (their own SRS docs are authoritative, same convention as v2.65/v2.66): (1) `docs/log-archive-component/` (`mountLogArchive()`) — trimmed-off content is now preserved to a shared, user-picked folder (File System Access API's `showDirectoryPicker()`) instead of discarded, one `<targetId>.<N>.log` per panel, rotating at a configurable size threshold with configurable retention; wired into `docs/textarea-search-component/`'s search bar so a commit also searches that entire archived history (`onSearchArchive`, FR-22..FR-24 there). (2) `docs/settings-dashboard-component/` (`#app_header`/`#settings_button`/`#settings_modal`) makes the rotation threshold/retention count user-configurable at runtime — `manifest.json`/`.env` were both requested first and ruled out as not reaching browser-side code in either dist target (see `docs/settings-dashboard-component/MRD.md`). |
| 2.68 | 2026-09-16 | Youngho Kim | Two more real bugs in `revealMatch()` (FR-12.8), reported directly by the user, both fixed in `docs/textarea-search-component/`'s own FR-8 — no `window-ui` SRS changes beyond this entry. (1) It never scrolled the PAGE to bring an off-screen panel into view, only its own internal scroll — fixed with `scrollIntoView()`. (2) The internal scrollTop calculation ignored line-wrapping — fixed with a hidden-mirror-`<div>` measurement. See `docs/textarea-search-component/DESIGN.md` and `MEMORY.md`. |
| 2.69 | 2026-09-16 | Youngho Kim | A deeper root cause behind the same class of report (FR-12.8), found after v2.68 shipped and reported directly by the user (a revealed match's gutter tick continuously drifting upward) — fixed in `docs/textarea-search-component/`'s own FR-25, no `window-ui` SRS changes beyond this entry. `helpers.ts`'s `appendLogPanelLine()` trimming shifts every character after the cut regardless of scrollTop preservation; now deferred to a much higher ceiling (`LOG_PANEL_PAUSED_MAX_CHARS`) while paused. See `docs/textarea-search-component/DESIGN.md` and `MEMORY.md`. |
| 2.70 | 2026-09-16 | Youngho Kim | FR-2.6's row-mode `state.rowSplitRatio` now persists to `localStorage` on drag end and is restored on load, requested directly by the user. Considered and rejected `chrome.storage.local`/a server `/settings` endpoint (the `#auto_discovery_toggle` pattern) and cookies/the Cache API (both suggested first) — this is a pure UI-convenience preference local to `window.html`, with no background/server process needing it, so plain `localStorage` is the simplest fit and matches `docs/settings-dashboard-component/`'s own precedent. New Playwright coverage: `tests/window-ui-equivalence/split-layout-persistence.spec.ts`. |
| 2.72 | 2026-09-17 | Youngho Kim | Revised FR-12.7 for the log-panel memory redesign: `appendLogPanelLine()` no longer reads or assigns `el.value` at all (in-place `setRangeText()` splices against its own character accounting), both ceilings are user-configurable via the Settings Dashboard, and `#result` — which `socket.ts` writes directly and which therefore had NO ceiling at all — is now trimmed on the `discover` event from `debugPanels.ts`. Requested directly by the user as a fundamental review of log-panel memory use after three incremental cap/throttle fixes hadn't resolved it; see `docs/textarea-search-component/` FR-31..FR-34 and `MEMORY.md`. |
| 2.71 | 2026-09-16 | Youngho Kim | Added FR-8.14: Motion Detection re-show wiring, requested directly by the user. New `motionDetection.ts` module (mirroring `earlyFireDetection.ts`'s own shape) listens for the player's new `'motiondetectionshow'` event and, on every `visible: true` (not just the first), re-fetches `SunapiManager.getMotionDetectionConfig(channelIndex)` and re-sets `player.motionDetectionRois` — layered on top of, not replacing, FR-8.12's existing eager connect-time fetch. Wired from `playerEvents.ts`'s `setupPlayerEvents()`, same one-call-per-element shape as `setupEarlyFireDetection()`. The actual event dispatch lives in `@melchi45/rtsp-over-websocket` (REQ-PLY-144). See `docs/window-ui/DESIGN.md`'s corresponding entry and `MEMORY.md`. |
| 2.72 | 2026-12-02 | Youngho Kim | FR-8.7 follow-up, reported directly by the user against a real device (192.168.44.40): (1) SIP teardown — the SIP button field and `SunapiManager`'s 500ms `action=check` poll were never turned off once started, so after SUNAPI Off / a failed init / reconnecting to another device, the previous connection's Call button stayed visible. New `sipCall.ts` `resetSipCall()` (stops an active `talk()`, calls the public `detectSipSupport(null)` → `supportSIP=false` + `stopSipCallPolling()`, then `applySipSupport(false)`) is now called from `on_change_use_sunapi_client()`'s Off branch, the start of `initSunapiManager()` (every reconnect path), and that chain's `.catch()`; a successful reconnect re-enables it via the existing `detectSipSupport(attributes)` call. (2) `applySipSupport(true)` now renders from `SunapiManager.callState`/`testCallState` instead of a hardcoded `Idle` — the poll only dispatches on a change against the manager's own private state, which survives reconnects, so rendering `Idle` while the manager still held e.g. `Ringing` could leave the UI permanently stale. (3) StartVMS/StopVMS failure bodies (HTTP 200 with `{"Response":"Fail","Error":{Code,Reason}}` — real capture: Code 610 "Already in a call" from a device whose own SIP state machine was stuck in-call) are now surfaced via `popup()`; previously `request()` resolved them silently. The underlying .40 symptom (device rejecting StartVMS as already-in-call, and its `action=check` `CallState` not matching `Ringing`/`Call`) is device-side and still under investigation. |
| 2.73 | 2026-12-14 | Youngho Kim | FR-6.1: recorded NVR playback as an explicit Milestone TODO rather than silently-dead behavior. `play()`'s NVR branch stays a no-op (unchanged from the original's fully-commented-out NVR path), but the spec's FR-6.1 bullet and `videoControl.ts`'s `play()` comment now flag it as deferred future work with the reason: it needs a real NVR account to design/verify, and none was available at the time (the lab's XRN-series NVRs — e.g. 192.168.82.164 — answer over HTTPS/443 with `Digest realm="Wisenet NVR"` but the tried `admin` credentials all returned 401). No behavior change; documentation/marker only. |
| 2.74 | 2026-12-14 | Youngho Kim | Added FR-6.13: `#bestshotfileter` + `#use_bestshotfilter`, previously two "Known dead controls", wired to the player's existing bestshot filter via the `bestshotfilter` observed attribute (`setBestshotFilter()` matches the select's `person`/`face`/`facerecognition`/`vehicle`/`licenseplate` string forms). Same "real capability that was never called from either UI" fix as FR-6.11's `#forward`/`#backward`. Set via the attribute, not the numeric-only public property setter, since the `RTSPOverWebSocketBestshotFilter` enum isn't a global here. The `#use_bestshotfilter` checkbox gates it (unchecked → `removeAttribute` → filter cleared); starts unchecked/disabled. Removed the corresponding row from § Known dead controls. `src/shared-v2/` only — `src/shared/` leaves both dead, same asymmetry as `#forward`/`#backward`/`#talk`. See DESIGN.md's FR-6.13 entry. |
| 2.75 | 2026-12-14 | Youngho Kim | Added FR-4.11 (`src/shared-v2/`-only): a connection-target change (Discovery row/topology selection, `#hostname`/`#port`/HTTP-HTTPS/`#channel`/`#profile`/`#device_type`/`#username`/`#password`) now stops an active stream, discards the element's stale internal `StreamPlayer`, and restarts an active Live stream against the new target; `initSunapiManager()` calls arriving mid-chain are queued for one re-run instead of dropped. Reported directly by the user: selecting 192.168.44.33 after 192.168.44.32 still connected to .32. New module `connectionChange.ts`. See DESIGN.md's matching deviation entry and TC-57. |
| 2.76 | 2026-12-14 | Youngho Kim | FR-4.11 revised per explicit user decision: a connection-target change while Playing/Paused now only stops the stream (and discards the stale `StreamPlayer`/re-inits SUNAPI as before) — no automatic re-play; the user presses Play to connect with the new values. This also supersedes FR-5.3's v1.57-era "restart a playing Live stream on profile pick" behavior (`applyProfileSelection()` now only calls `changeprofile()`). TC-57 updated. |
| 2.77 | 2026-12-14 | Youngho Kim | Added FR-12.8 (log-panel auto-scroll never forces a layout per appended line) and extended FR-4.11 (Discovery selection runs the SUNAPI switch's full Off branch). Both reproduced live against a TID-A801 (192.168.44.33), reported directly by the user as "that camera won't play": the page froze (main thread ~90% in `appendLogPanelLine()`/`scrollbottomonvif()` per CPU profile) under its per-frame ONVIF metadata, and after switching .32 → .33 the SIP `sipcall&action=check` poll kept hitting .32 while the Video Source list still showed .32's profiles. See DESIGN.md v2.00 and `MEMORY.md`. |
| 2.78 | 2026-12-14 | Youngho Kim | Added FR-8.15 (`src/shared-v2/`-only, extension-only): SIP call status over the SUNAPI WebSocket DataStream (`ws(s)://<device>/ws/datastream`, `get_sip_call_status`, hanwhavision/wisenet_product PR #939) replaces FR-8.7's 0.5s `network.cgi?msubmenu=sipcall&action=check` polling once a subscription is confirmed; polling remains the fallback whenever the socket isn't available or drops. Requested directly by the user. Verified live on TID-A800 192.168.44.32 and TID-A801 192.168.44.33. |
| 2.79 | 2026-12-14 | Youngho Kim | FR-8.15 tightened per the user: SIP call state checking — both FR-8.7's `action=check` polling and the WebSocket DataStream subscription — happens only for a model whose `attributes.cgi` reports `Network/Support/SIP` (item 0, now an explicit, tested requirement: the channel re-checks it before taking over polling and before restarting it). Logic split into the DOM-free `sipCallStatusChannel.ts` so it is covered by `npm run test:unit` (TC-60, TC-61); Playwright TC-62/TC-63 cover the non-SIP and no-native-transport paths. |
| 2.80 | 2026-12-15 | Youngho Kim | Added FR-6.14 (`src/shared-v2/`-only): fisheye dewarp. For cameras whose `attributes.cgi` reports `Image/Support/FisheyeLens`, the page works out the lens (FOV/projection from a verified model table — SUNAPI exposes neither — and mount from `image.cgi?msubmenu=fisheyelens`) and hands it to the player's `fisheye` property; the player's right-click menu then offers a **Dewarp** group (Original / Dewarp / Panorama / Double Panorama / Quad / Rotate / Hemisphere / 1O + 3R / 1O + 8R / 4R) drawn by the player package itself (melchi45/rtsp-over-websocket: `FisheyeDewarpView`). Non-fisheye cameras never see the group. Image-circle check when a layout is first picked. |
| 2.81 | 2026-12-15 | Youngho Kim | FR-15.5 real bug fix, found by TC-28 on CI's slower runner: turning SUNAPI Off while an `initSunapiManager()` chain was still running did not stick — the chain's last step re-checked `#use_sunapi_client_checkbox` and re-attached `player.sunapiClient`. The Off branch now bumps `state.sunapiInitGeneration` and drops any queued re-run; a chain that settles under an older generation re-applies the Off state (`applySunapiOffState()`, the Off branch's own body) instead, and shows no error popup if it failed. TC-71. |
| 2.82 | 2026-12-15 | Youngho Kim | Added FR-2.7 (`src/shared-v2/`-only, extension target): the DISCOVERY log panel (`#result`) now shows one `JSON.stringify(result)` line per discovery result in the extension too. Requested directly by the user. Before this it stayed empty there — legacy behavior as well — because the service worker runs discovery and its `socket.ts` has no `document`; the page only got results as runtime messages, which fed the table alone. |
| 2.83 | 2026-12-15 | Youngho Kim | Added FR-1.5 (`src/shared-v2/`-only): static demo banner for the GitHub Pages build (`.github/workflows/pages.yml`). Requested directly by the user. Compiled in only when the build runs with `WISENET_STATIC_DEMO=1`. |
| 2.84 | 2026-12-15 | Youngho Kim | Added FR-1.6 (`src/shared-v2/`-only, GitHub Pages build): the static demo lists the devices the installed Wisenet extension discovers, and Start/Stop Discovery drive that connection. Requested directly by the user, scoped to the device list and discovery only (no camera access). FR-1.5's banner now has three states. |
| 2.85 | 2026-12-15 | Youngho Kim | FR-4.10: on an `https://` page the lock never reached the player. It ran before any player was selected, so `changehttptype()`/`onchangehttptype()` threw silently, and `onPlayerSelect()` then copied the markup default `port="80"` back into `#port`. The result was HTTPS radios + port 80 + `player.https` false, so SUNAPI went to `https://<host>:80`. Reported directly by the user on GitHub Pages. The lock now writes `#port` and every player's `.port`/`.https` directly. |
| 2.86 | 2026-12-16 | Youngho Kim | Added FR-12.9 (`src/shared-v2/`-only): ONVIF event popups. A `tt:Event` notification that turns on pops a short toast over the video (label, source, time), independent of the ONVIF Information panel's "Use" checkbox, configurable in the ⚙️ Settings dashboard. New component `src/component/toast/` — see `docs/toast-component/`. Requested directly by the user. See DESIGN.md v2.09. |
| 2.87 | 2026-12-16 | Youngho Kim | Added FR-2.8 (`src/shared-v2/`-only): log dock. The four log panels (FR-12) move from `#control-panel` into `#log_dock` under the video, as a one-open-at-a-time tab row; a new `#stage` wrapper takes over FR-2.6's row-mode split from `#video-panel`. Requested directly by the user (the right column was far too long). See DESIGN.md v2.10. |
| 2.88 | 2026-12-16 | Youngho Kim | Added FR-12.10 (`src/shared-v2/`-only): the Discovery panel gets the same header controls as Debug/ONVIF — a "Use" checkbox, a "Clear" button and a Beautify On/Off switch (default Off) — and the RTSP panel a "Clear" button. Requested directly by the user. `socket.ts`'s own `#result` writes are now routed through the page's append path. See DESIGN.md v2.11. |
| 2.89 | 2026-12-16 | Youngho Kim | Added FR-4.12 (`src/shared-v2/`-only): Control panel layout — a connection card with Connect/Disconnect and a status line that names the failure reason, a device summary card, Video/Audio/Tools/Advanced tabs, and discovery-table row actions (Connect, web page), double-click to connect, recent devices and a collapsible list. Requested directly by the user ("implement all" of the proposed Control-panel review). FR-3.1's label typo fixed. See DESIGN.md v2.12. |
| 2.90 | 2026-12-16 | Youngho Kim | Added FR-6.15 (`src/shared-v2/`-only): stream-stall loader. Reported directly by the user: the player's own `div#loader.loader` stayed on screen after playback had stopped. The package loader is now turned off (FR-14.2 `.loading = false`) and replaced by a page overlay that shows only while the player is PLAYING and no video frame has arrived for 2.5 s (or the player reports `waiting`), and says whether RTSP traffic (e.g. GET_PARAMETER keep-alives) is still arriving. Stop/Pause/close always hide it. `#use_waiting_icon` is now wired (removed from the dead-controls table). See DESIGN.md v2.13. |
| 2.91 | 2026-12-16 | Youngho Kim | Added FR-7.9 (`src/shared-v2/`-only): Playback UI cleanup from a review the user asked for, then "implement all": transport group next to Play/Pause (frame-step icons, speed, Go Live), one locale-independent position readout, Playback filter row, calendar legend, FrameDrop hidden in Playback; plus the Event Timeline changes in `docs/event-timeline-component/SRS.md` v2.19 (playhead label, axis end labels, Selected Time chip, single Overlapped Id hidden). See DESIGN.md v2.14. |
| 2.92 | 2026-12-16 | Youngho Kim | FR-6.4 (`src/shared-v2/`-only): I Frame Only works — `#iframe` gets its own handler that sets the player's `iframe` and restarts a running session; needs rtsp-over-websocket REQ-PLY-148 (requested directly by the user: "I Frame Only 플레이어 패키지 수정해줘"). See DESIGN.md v2.15. |
| 2.93 | 2026-12-16 | Youngho Kim | Added FR-4.12.5 (`src/shared-v2/`-only): the connection card is a label-above grid form (host field takes the free width, User/Password share a row, side by side with the target row on a wide card; Connect/Disconnect beside the status line). A `checkUserAccount()` AuthError is now an amber `attention` status naming the empty field (marked `aria-invalid`) instead of a red "Missing connection details" plus the raw message. Requested directly by the user (connection inputs crowded to the left with too little spacing). See DESIGN.md v2.16. |
| 2.94 | 2026-12-16 | Youngho Kim | FR-7.7 v2.94: `timestamp` handling coalesced to one animation frame (readout, marker and FR-6.11's step-button fallback written at most once per paint, from the newest value; STOPPED/PAUSED flush a queued frame first). Added FR-7.8.7: a reply to a superseded Calendar search (month, day/preset, Rule, channel) is ignored and a superseded Overlapped Id reply no longer fires its own `getTimeline()`; the manual flow (FR-7.1) does the same. Requested directly by the user after a Playback efficiency review. See DESIGN.md v2.17. |
| 2.95 | 2026-12-16 | Youngho Kim | FR-7.5 v2.95: speed is a direction toggle (`#speed_direction`) plus a magnitude-only `#speed`; the 0x options are dropped. FR-7.9.4 v2.95: the bestshot filter moves next to Show AI Bestshot (`#bestshotfilter_info`, Playback only) and the "Playback filter" group is removed. Selected Time's times are `HH:mm:ss` text (`docs/event-timeline-component/SRS.md` FR-17.5). Step 2 of the user's Playback screen review, requested directly by the user. See DESIGN.md v2.18. |
| 2.96 | 2026-12-16 | Youngho Kim | FR-7.6 v2.96: `updateTimeline()` updates the timeline in place (`setData()`, event-timeline FR-18) instead of destroying and re-mounting it, when it mounted the current one with the same flow callbacks. Added FR-7.8.8: calendar searches for a fixed range (month search, day click, and a Rule change on a day) are cached (`searchCache.ts`), cleared on every SUNAPI (re)connection. Step 3 of the user's Playback screen review, requested directly by the user. See DESIGN.md v2.19. |
| 2.97 | 2026-12-16 | Youngho Kim | FR-7.9.7 v2.97: the Event Timeline toolbar separates search presets ("Last") from zoom ("Zoom": −, readout, +, Fit — formerly Reset), event-timeline FR-19. Step 1 of the layout plan (A-4, option a: presets keep searching `[now − preset, now]`), approved directly by the user. See DESIGN.md v2.20. |
| 2.98 | 2026-12-16 | Youngho Kim | Added FR-7.8.9: after a day is picked the calendar collapses to a date button (`#playback_calendar_toggle`) and opens as a popup (`#playback_calendar_popup`, calendar + legend), so `#timeline` takes the row. Step 2 of the layout plan (A-5), requested directly by the user. See DESIGN.md v2.21. |
| 2.99 | 2026-12-17 | Youngho Kim | Added FR-2.9: Playback timeline dock — `#timeline` moves from the Video tab into a Playback-only `#playback_dock` in `#stage`, between the video and the log dock; the log dock's height leaves room for it. FR-7.8.9 updated (the collapsed calendar no longer gives `#timeline` the row). Step 3 of the layout plan (A-7, timeline only), requested directly by the user. See DESIGN.md v2.22. |
| 3.00 | 2026-12-17 | Youngho Kim | Added FR-2.10: in row mode, Playback (while `#playback_dock` shows) widens the left column to at least 50%; Live restores the Live ratio; a drag during Playback is remembered under its own key. Requested directly by the user after FR-2.9 left the timeline ~370 px wide at the default 30% split. See DESIGN.md v2.23. |
| 3.01 | 2026-12-17 | Youngho Kim | Added FR-13.2 (DEVIATION): the Capture modal fits the image. Reported directly by the user with a screenshot: a real capture (full sensor size) spilled out of the 480 px `.modal-content-popup` box, past its close button. See DESIGN.md v2.24. |
| 3.02 | 2026-12-22 | Youngho Kim | Playback time selection fixes, reported by the user (clicking a Normal item never changed Selected Time) and reproduced on a real camera (192.168.44.40, TNM-C2712TDR): FR-6.3 stops a running Live stream before switching to Playback; FR-6.9's STOPPED rewind follows the session's own play type and never overwrites a newer pick, and `play()` re-applies a newer pick over the player's resume position; FR-7.6's single click now applies while PLAYING (no seek). Event-timeline v2.24 FR-21 fixes item lookup after an in-place update and picks the item by time. See DESIGN.md v2.25. |
| 3.03 | 2026-12-22 | Youngho Kim | FR-11.1 (DEVIATION): the player's `changefullscreen` no longer re-toggles `.fullscreen`; it only mirrors the state into `#fullscreen`. Needed for rtsp-over-websocket REQ-PLY-149 (issue #6, PR melchi45/rtsp-over-websocket#8), whose setter really enters/leaves, so the echo would leave fullscreen right after entering it. Works on 1.1.19 too. See DESIGN.md v2.26. |
| 3.04 | 2026-12-22 | Youngho Kim | rtsp-over-websocket 1.1.20 (REQ-PLY-149/150, issues #6/#7): FR-6.9's `play()` `startTime` re-assignment (v3.02 workaround for #7) and FR-7.8.9's Escape `keyup` swallow (workaround for #6) are removed. See DESIGN.md v2.27. |
| 3.05 | 2026-12-22 | Youngho Kim | FR-7.9.8: the Event Timeline toolbar fits one row at its usual width and the overview strip reads as a day minimap (event-timeline FR-22). Step 1 of the timeline redesign (proposal "D": one-row toolbar + day minimap + event list, plus lane sub-labels from `dynamicrules`/`dynamicrulesoptions`), approved directly by the user with the recommended options: app colors kept, list scoped to the zoom window and collapsed on narrow hosts, presets kept at 1H–1Y, one PR per step. See DESIGN.md v2.28. |
| 3.06 | 2026-12-22 | Youngho Kim | FR-7.9.9: Event Timeline rows show their event type and item count under the RuleName, and items a hover card (event-timeline FR-23). The type is each configured rule's `EventSources[].EventName_<Language>` from `dynamicrules`, else `dynamicrulesoptions`' `Type_<Language>` for the same channel and `Type` (now also fetched, `state.dynamicRuleOptions`), else the raw `Type`. Also fixes the playhead drawn too far right on narrow hosts. Step 2 of 3. See DESIGN.md v2.29. |
| 3.07 | 2026-12-22 | Youngho Kim | FR-7.9.10: the Event Timeline gets an event list (the Rule rows' items in the zoom window, by RuleName; Normal left out) and previous/next event buttons (event-timeline FR-24). The list is collapsed behind an "Events" toggle at the timeline's usual width under the video and shown by default on a wider host. Step 3 of 3. See DESIGN.md v2.30. |
| 3.08 | 2026-12-23 | Youngho Kim | FR-7.9.11: the Event Timeline takes the layout of the approved design (event-timeline FR-25): an "Overview" row above the list and the lanes, a 300 px list with time-of-day entries and the window's range, 36 px lanes with colour dots and gridlines. `formatClock` uses the same zone as the axis. Requested by the user, who found the design not applied. |
| 3.09 | 2026-12-23 | Youngho Kim | FR-7.9.12: the Event Timeline toolbar follows the approved design (event-timeline FR-26): one row with the start date and a "Selected time" chip, Rule, Overlapped Id, then ‹ ☰ ›, the presets and the zoom buttons; the end time moved into a popover opened from the chip. |
| 3.10 | 2026-12-23 | Youngho Kim | Added FR-12.11 (`src/shared-v2/`-only, extension only): a "Local WebSocket discovery server" section in the ⚙️ Settings dashboard, controlling the native host's new opt-in `ws://127.0.0.1:<port>/discover` server that runs alongside `externally_connectable`. Requested directly by the user. Full spec in `docs/local-ws-discovery-server/`. See DESIGN.md v2.33. |
| 3.11 | 2026-12-23 | Youngho Kim | New FR-7.10: Playback times are the device's wall clock whatever zone the browser is in (search ranges, the timeline extent and axis, items, the list, Selected Time). Found on a real camera (KST) from a browser checked against the approved design: the timeline ran 09:00–08:59 and list times and Selected Time disagreed. FR-7.6: a double-click now always plays from what was double-clicked -- stopped or paused it starts playback, in a session started with an end time it stops and plays again, only an open-ended session is seeked; before, it acted only while PLAYING and only by seeking, which a session with an end time ignores. |
| 3.12 | 2026-12-23 | Youngho Kim | FR-7.9.13: the Event Timeline matched to the approved design on a real camera (event-timeline FR-27), after the user found it still differed: "Day overview", round `HH:mm` ticks (00:00 ... 24:00 for a day) in the playback zone, lane colours by event kind, the orange playhead moved to a selected event while nothing plays, the list beside the lanes at the usual width. |
| 3.13 | 2026-12-23 | Youngho Kim | Added FR-1.7 (`src/shared-v2/`-only, GitHub Pages build): the static demo falls back to the native host's local WebSocket discovery server (`ws://127.0.0.1:<port>/discover`, `docs/local-ws-discovery-server/`) when the extension can't be reached, so the device list also works in browsers without the extension. `?transport=` and `?wsport=` select the source. FR-1.5 gains a fourth banner state, `connected-ws`; FR-1.6's "unavailable" now falls back first. Requested directly by the user. See DESIGN.md v2.36. |
| 3.14 | 2026-12-23 | Youngho Kim | Added FR-12.12 (`src/shared-v2/`-only, extension only): a "Browser startup" section in the ⚙️ Settings dashboard -- "Open this window when the browser starts" (default off) and "Start minimized"; `background.ts` opens the toolbar-icon window from `chrome.runtime.onStartup`. Requested directly by the user ("Edge 시작시 자동으로 시작"). See DESIGN.md v2.36. |
| 3.15 | 2026-12-24 | Youngho Kim | Added FR-4.12.6 (`src/shared-v2/`-only, every page): help for an https:// camera whose certificate the browser rejects -- an "Open camera to accept certificate" button under a failed connection's hint, and a "Camera certificate" section in the ⚙️ Settings dashboard. Requested directly by the user after the GitHub Pages demo could not reach a camera. FR-1.5's banner text now names the two steps an https:// camera needs there instead of saying camera access is unavailable. |
| 3.16 | 2026-12-24 | Youngho Kim | FR-7.6: a double-click on an entry of the timeline's event list plays that event, the same as a double-click on its bar (event-timeline FR-28). Requested directly by the user. |
| 3.17 | 2026-12-24 | Youngho Kim | Added FR-16 (`src/shared-v2/`-only, every page): UI language -- a Language section first in the ⚙️ Settings dashboard (Auto + 20 languages) and translated text for the header, toolbar, panel titles, connection card and status line, device summary, Control tab names and every Settings section. Requested directly by the user (ROADMAP F9 phase 1, "최소 16개 언어, 최대 25개 언어"). Spec: `docs/i18n-component/`. |
| 3.18 | 2026-12-24 | Youngho Kim | Added FR-2.11 (`src/shared-v2/`-only, every page): `#discovery_export_csv` saves the discovery list as CSV (ROADMAP F2). |
| 3.19 | 2026-12-25 | Youngho Kim | Added FR-2.12 (discovery list checks, ROADMAP F3), FR-6.16 (player keyboard shortcuts, ROADMAP F20) and FR-12.13 (event history, ROADMAP F28). All `src/shared-v2/`-only. |
| 3.20 | 2026-12-25 | Youngho Kim | FR-2.12: "Other subnet". Added FR-2.13 (saved devices and sites, ROADMAP F19) and FR-7.11 (playback bookmarks, ROADMAP F30). |
| 3.21 | 2026-12-25 | Youngho Kim | FR-4.7 fix (extension): a port other than 80/443 no longer switches the connection to HTTP. |
| 3.22 | 2026-12-28 | Youngho Kim | Added FR-2.14: `#discovery_report` saves the discovery list as a printable installation report (ROADMAP F15). |
| 3.23 | 2026-12-28 | Youngho Kim | FR-4.11: Play pressed while the SUNAPI chain is running waits for it, instead of starting a stream that the end of the chain discards. |
| 3.24 | 2026-12-28 | Youngho Kim | Added FR-2.15: "Check devices" reads model, firmware, storage, recording setup and clock of several devices (extension only, ROADMAP F4). FR-2.14 fills in the devices checked there. |
| 3.25 | 2026-12-29 | Youngho Kim | FR-2.12: "No password". FR-2.14: security checks in the report (ROADMAP F26). |
| 3.26 | 2026-12-29 | Youngho Kim | Added FR-2.16: "Test network" in the "Check devices" dialog (ROADMAP F25). |
| 3.27 | 2026-12-29 | Youngho Kim | Added FR-2.17: camera tour (ROADMAP F29). |
| 3.28 | 2026-12-29 | Youngho Kim | Added FR-2.18: multi-camera view, 2×2 (ROADMAP F5). |
| 3.29 | 2026-12-29 | Youngho Kim | FR-2.18: pages of four cameras. |
| 3.30 | 2026-12-29 | Youngho Kim | Added FR-5.4: several channels of the connected camera at once (ROADMAP F36). |
| 3.31 | 2026-12-29 | Youngho Kim | FR-12.11: the section can copy the MCP settings (ROADMAP F37), see `docs/local-ws-discovery-server/SRS.md` FR-4.5. |
| 3.32 | 2026-12-29 | Youngho Kim | Added FR-4.13: in the extension an HTTP device logs in through the native host. FR-2.18: a tile counts as playing from its first picture. Both found on real devices. |
| 3.33 | 2026-12-29 | Youngho Kim | Added FR-5.5: channel grid in the video panel, several channels of the connected camera at once (ROADMAP F38). It replaces the dialog of FR-5.4. FR-2.10: the wide layout also while the grid shows. |
| 3.34 | 2026-12-29 | Youngho Kim | FR-2.15: optional snapshot of every checked device; FR-2.14 shows it in the report (ROADMAP F15). |
| 3.35 | 2026-12-29 | Youngho Kim | FR-2.15, FR-2.17, FR-2.18, FR-4.12.4: saved accounts, extension only ([`docs/saved-accounts/`](../saved-accounts/SRS.md), ROADMAP F11). |
| 3.36 | 2026-12-29 | Youngho Kim | FR-2.18: 3×3 in the multi-camera view (ROADMAP F5); its dialog follows the window height. |
| 3.37 | 2026-12-29 | Youngho Kim | FR-12.11: the section can also copy the settings for MCP over HTTP (ROADMAP F37, MCP-1), see `docs/local-ws-discovery-server/SRS.md` FR-4.6. |
| 3.38 | 2026-12-29 | Youngho Kim | FR-12.11: the copied MCP settings have no token when the native host keeps it in a file, see `docs/local-ws-discovery-server/SRS.md` FR-4.5. |
| 3.39 | 2026-12-29 | Youngho Kim | FR-4.12.1, FR-2.15: **Remember the account** is also in the connection card and stays as it was left ([`docs/saved-accounts/`](../saved-accounts/SRS.md) FR-1). |
| 3.40 | 2026-12-29 | Youngho Kim | Check of the saved accounts at the start: a line under the discovery list and a section in ⚙️ Settings, extension only ([`docs/saved-accounts/`](../saved-accounts/SRS.md) FR-7). |
| 3.41 | 2026-12-29 | Youngho Kim | FR-2.15: a click on a heading sorts the table. |
| 3.42 | 2026-12-29 | Youngho Kim | FR-4.12.1, FR-2.15: a warning before an account is saved for a device without HTTPS, extension only ([`docs/saved-accounts/`](../saved-accounts/SRS.md) FR-1). |
| 3.43 | 2026-12-30 | Youngho Kim | FR-12.11: the section can also copy a command for Claude Code (ROADMAP F37, MCP-2), see `docs/local-ws-discovery-server/SRS.md` FR-4.7. |
| 3.44 | 2026-12-30 | Youngho Kim | Added FR-5.6: no camera can stop the page. Real bug: a reload could hang while the 3×3 view was signing in. |
| 3.45 | 2026-12-30 | Youngho Kim | Added FR-12.14: desktop notifications about changed cameras (ROADMAP F39). |
| 3.46 | 2026-12-30 | Youngho Kim | Added FR-12.15: check results for AI apps (ROADMAP F37, MCP-3). The desktop notifications of v3.45 are FR-12.14: FR-12.13 is the event history. |
| 3.47 | 2026-12-30 | Youngho Kim | FR-7.10 (6): a recording search made while the device is still connecting waits for its time zone. |
| 3.48 | 2026-12-30 | Youngho Kim | Added FR-12.16: snapshots for AI apps (ROADMAP F37, MCP-7). |
| 3.49 | 2026-12-30 | Youngho Kim | FR-4.12.1: Connect in Playback starts Play only when a start time is picked. FR-4.11: a waiting Play that the player refuses enables Play again (#138). |
| 3.50 | 2026-12-30 | Youngho Kim | FR-2.18: the cameras of the multi-camera view can be chosen (ROADMAP F5). |
| 3.51 | 2026-12-31 | Youngho Kim | Added FR-2.19: other ONVIF devices (ROADMAP F8). |
| 3.52 | 2026-12-31 | Youngho Kim | Added FR-2.20: search of an IP range (ROADMAP F8). |
| 3.53 | 2026-12-31 | Youngho Kim | FR-2.19: ONVIF devices are shown in the discovery list with a badge, at the owner's request, instead of a list below it. |
| 3.54 | 2026-12-31 | Youngho Kim | Tools tab: `#analysis_control`, video analysis (extension only), specified in [`docs/video-analysis/`](../video-analysis/SRS.md). |
| 3.55 | 2026-12-31 | Youngho Kim | Tools tab: `#recording_control`, recording (extension only), specified in [`docs/recording/`](../recording/SRS.md). |
| 3.56 | 2026-12-31 | Youngho Kim | Tools tab: `#recording_format` and `#recording_dash_hint`, MPEG-DASH ([`docs/recording/`](../recording/SRS.md) FR-5). |
| 3.57 | 2026-12-31 | Youngho Kim | FR-5.5: layouts 1×1, 2×2 and 3×3 in the bar of the channel grid (ROADMAP F42). |
| 3.58 | 2026-12-31 | Youngho Kim | FR-2.18: Record in the multi-camera view (extension only), specified in [`docs/recording/`](../recording/SRS.md) FR-6. |
| 3.59 | 2026-12-31 | Youngho Kim | FR-8.7: the first test call result that a device reports after connecting opens no popup (issue #170). |
| 3.60 | 2026-12-31 | Youngho Kim | Tools tab: set times and deleting old recordings ([`docs/recording/`](../recording/SRS.md) FR-7, FR-8). |
| 3.61 | 2026-12-31 | Youngho Kim | Tools tab: recording only on events ([`docs/recording/`](../recording/SRS.md) FR-9). |
| 3.62 | 2026-12-31 | Youngho Kim | Tools tab: evidence files of recordings ([`docs/recording/`](../recording/SRS.md) FR-10). |
| 3.63 | 2026-12-31 | Youngho Kim | Tools tab: `#recording_range`, a range of Playback to a file ([`docs/recording/`](../recording/SRS.md) FR-11). |
| 3.64 | 2026-12-31 | Youngho Kim | FR-5.5: layouts 1×2, 2×1, 1+3 and 1+5 of the channel grid (ROADMAP F42). |
| 3.65 | 2026-12-31 | Youngho Kim | FR-2.18: Analyze video in the multi-camera view (extension only), specified in [`docs/video-analysis/`](../video-analysis/SRS.md) FR-7. |
| 3.66 | 2026-12-31 | Youngho Kim | Settings: **Event alerts** (`#settings_alerts`, extension only), specified in [`docs/event-alerts/`](../event-alerts/SRS.md). |
| 3.67 | 2026-12-31 | Youngho Kim | Added FR-2.21: device status (extension only, ROADMAP F13). |
| 3.68 | 2026-12-31 | Youngho Kim | Added FR-2.22: bandwidth per stream (ROADMAP F25). |
| 3.69 | 2026-12-31 | Youngho Kim | Added FR-2.23: channels of a recorder (ROADMAP F16). FR-6.1: Play also plays an NVR, Live only. FR-5.1: a typed channel stays selected when the list of channels arrives. |
| 3.70 | 2027-01-01 | Youngho Kim | Added FR-2.24: set the time of devices (ROADMAP F14), with the confirmation that other settings are to use. |
| 3.71 | 2027-01-01 | Youngho Kim | Added FR-2.25: video settings of several cameras (ROADMAP F23). FR-2.24: before a valid choice the button says 0 devices. |
| 3.72 | 2027-01-01 | Youngho Kim | Added FR-2.26: time and video settings in a file, and back (ROADMAP F18). |
| 3.73 | 2027-01-01 | Youngho Kim | ⚙️ Settings has a section **Video analysis**, and the Tools tab a line `#analysis_engine`: [`docs/video-analysis/SRS.md`](../video-analysis/SRS.md) FR-8, FR-9. |
| 3.74 | 2027-01-01 | Youngho Kim | ⚙️ Settings: **Let AI apps read the results of the video analysis** (FR-12.16 has the others for AI apps), see [`docs/mcp-server.md`](../mcp-server.md#what-the-video-analysis-sees). |
| 3.75 | 2027-01-01 | Youngho Kim | **People seen…** in the Tools tab and the multi-camera view, and a switch in ⚙️ Settings: [`docs/video-analysis/SRS.md`](../video-analysis/SRS.md) FR-10. |
| 3.76 | 2027-01-01 | Youngho Kim | **Ask about the cameras** in the header and the panel at the right edge: [`docs/ai-requests/SRS.md`](../ai-requests/SRS.md). |
| 3.77 | 2027-01-01 | Youngho Kim | Added FR-12.17: tells that there is a new version (ROADMAP F56, step 1). |
| 3.78 | 2027-01-01 | Youngho Kim | Added FR-2.27: storage calculator (ROADMAP F47). |
| 3.79 | 2027-01-01 | Youngho Kim | Added FR-2.28: compatibility check (ROADMAP F43). |
| 3.80 | 2027-01-01 | Youngho Kim | Added FR-2.29: standard settings (ROADMAP F44). |
| 3.81 | 2027-01-01 | Youngho Kim | Added FR-2.30: picture problems in the device status (ROADMAP F45). |
| 3.82 | 2027-01-01 | Youngho Kim | Ask about the cameras: sentences and calculations, see [`docs/ai-requests/SRS.md`](../ai-requests/SRS.md) v1.1. |
| 3.83 | 2027-01-01 | Youngho Kim | Added FR-2.31: outage history (ROADMAP F48). |
| 3.84 | 2027-01-01 | Youngho Kim | Added FR-2.32: floor plan (ROADMAP F51). |
| 3.85 | 2027-01-01 | Youngho Kim | Added FR-2.33: installation checklist (ROADMAP F53). |
| 3.86 | 2027-01-02 | Youngho Kim | Added FR-6.17: pixel density (ROADMAP F54). |
| 3.87 | 2027-01-02 | Youngho Kim | The Tools tab has **Recordings…** (`#recordings_open`, `#recordings_modal`, extension only): see [`docs/recording/SRS.md`](../recording/SRS.md) FR-12 and FR-13 (ROADMAP F46). |
| 3.88 | 2027-01-02 | Youngho Kim | The Tools tab has **Keep for the search** and **Search…** (`#analysis_keep`, `#analysis_search`): see [`docs/video-analysis/SRS.md`](../video-analysis/SRS.md) FR-11 (ROADMAP F49). |
| 3.89 | 2027-01-02 | Youngho Kim | The list of recordings has **Analyze** and **Analyze for the search**: see [`docs/video-analysis/SRS.md`](../video-analysis/SRS.md) FR-11. |
| 3.90 | 2027-01-02 | Youngho Kim | The list of recordings has **Hide people…** (`#recordings_hide`, `#hide_panel`): see [`docs/recording/SRS.md`](../recording/SRS.md) FR-14 (ROADMAP F50). |
| 3.91 | 2027-01-02 | Youngho Kim | **Time-lapse…** in the Tools tab (`#lapse_open`, `#lapse_modal`): see [`docs/time-lapse/SRS.md`](../time-lapse/SRS.md) (ROADMAP F55). Copies and time-lapses in the list of recordings have no **Analyze** button. |
| 3.92 | 2027-01-02 | Youngho Kim | **Usual times…** in the Tools tab (`#analysis_usual`, `#usual_modal`): see [`docs/video-analysis/SRS.md`](../video-analysis/SRS.md) FR-12 (ROADMAP F63). |
| 3.93 | 2027-01-02 | Youngho Kim | FR-2.19: an ONVIF device's row has a button for its live video, in a window of its own (ROADMAP F52, [`docs/onvif-live/`](../onvif-live/SRS.md)). |
| 3.94 | 2027-01-02 | Youngho Kim | Added FR-12.18: messages to another program (ROADMAP F33). |

## Conventions

- `FR-<section>.<n>` numbering, one section per panel/behavior group (matches `window.html`'s own
  structure).
- "Player" means `getSelectedPlayer()` — the currently-selected `<rtsp-over-websocket>` element.
- Unless stated otherwise, every listed handler is synchronous DOM state; SUNAPI-dependent steps say
  so explicitly.

## FR-1: Toolbar

- **FR-1.1**: `#init`/`#disconnect` start/stop discovery (`socket.start()`/`socket.stop()`),
  mutually toggling each other's `disabled` state.
- **FR-1.2**: `#auto_discovery_toggle` persists to `chrome.storage.local` (extension) or `POST
  /settings` (nodejs); on load, its state is read back the same way and, if on, disables
  `#init`/`#disconnect` (automatic mode owns discovery, per `docs/architecture.md`). **v2.6**: outside
  the extension, turning this on/reading it back as on also calls `socket.start()` (off calls
  `socket.stop()`) — in the extension, `background.ts`'s service worker independently keeps
  discovery running regardless of `window.html`, so disabling Start/Stop there is purely cosmetic;
  outside it, nothing else opens this page's own `/discover` WebSocket, so disabling Start/Stop
  without also calling `socket.start()` left the toggle's "on" state showing nothing and blocking the
  only control that could fix that. `server.ts`'s own background UDP loop was already running
  correctly the whole time — this was purely a client-side gap. Reported directly by the user
  (works in the extension, not via the nodejs server).
- **FR-1.3**: The dark-mode switch (`#toggle`, mounted via `mountSwitch` as `theme_switch`) sets
  `document.documentElement`'s `data-theme` attribute and swaps the toolbar icon image/label between
  "Dark Mode"/"Light Mode".
- **FR-1.4**: `#web` "Show Web Area" toggles `#webdiv` visibility; starts disabled and is enabled
  only once a device is selected (FR-2.5).
- **FR-1.5** (`src/shared-v2/`-only, v2.83): when built with `WISENET_STATIC_DEMO=1` (only
  `.github/workflows/pages.yml` sets it) and not running as the extension, `#app_header` shows a
  `#static_demo_banner` note (`role="note"`) between the title and the ⚙️ button saying device
  discovery and camera access are unavailable on the static GitHub Pages site (camera wording changed
  in v3.15, see below). GitHub Pages has no
  `examples/server.ts` behind it, so `/discover` and `/settings` fail, and an https:// page cannot
  reach http:// cameras. Every other build compiles the banner out (`__WISENET_STATIC_DEMO__` is a
  Vite `define` constant), so the Playwright suite and the shipped extension never see it.
  Since v2.84 the banner has three states (`data-state`): `unavailable` (no extension reachable),
  `connected` (FR-1.6), `disconnected` (the user clicked Stop Discovery). Since v3.13 a fourth,
  `connected-ws` (FR-1.7), and `unavailable` means neither source answered.
  Since v3.15 the banner no longer says camera access is unavailable: every state ends with one
  sentence saying an https:// camera needs its certificate accepted (⚙️ → Camera certificate,
  FR-4.12.6) and local network access allowed, and that http:// cameras cannot be reached.
- **FR-1.6** (`src/shared-v2/`-only, GitHub Pages build, v2.84): on load, the static demo opens
  `chrome.runtime.connect('ihcdpceodailngfjicepeliafblopphg')` (`modules/extensionBridge.ts`) without
  starting a new round. When the extension answers `wisenet-known-devices`, every device in it, and
  every later `wisenet-discover-result`, goes to the table (`addDiscoveredDeviceRow()`) and to
  `#result` (FR-2.7's `appendDiscoveryLogLine()`); the banner shows `connected`, `#init` is disabled
  and `#disconnect` enabled. `#init` sends `wisenet-start-discovery` (connecting first if needed);
  `#disconnect` closes the port (the table keeps its rows). `#auto_discovery_toggle` is disabled (no
  `/settings` server; the extension's own setting is not this page's to change). If
  `chrome.runtime.connect` doesn't exist (no extension lists this origin) or the port closes, the
  page falls back to FR-1.7 (since v3.13; before that, and still with `?transport=extension`, the
  banner shows `unavailable`). The extension side (`background.ts` `onConnectExternal`) accepts only
  ports whose `sender.origin` is `https://melchi45.github.io` and exposes nothing beyond the device
  list and the start/re-broadcast request — see `docs/architecture.md`.
- **FR-1.7** (`src/shared-v2/`-only, GitHub Pages build, v3.13): **local WebSocket fallback.**
  `modules/localWsBridge.ts` opens `ws://127.0.0.1:<port>/discover` -- the native host's opt-in
  server (`docs/local-ws-discovery-server/`), reachable from any browser.
  - Source selection (`modules/extensionBridge.ts`): `?transport=ws` uses only this;
    `?transport=extension` only FR-1.6; anything else (auto) tries FR-1.6 first and falls back here
    when `chrome.runtime.connect` is missing, throws, or its port closes.
  - `<port>` is `?wsport=` when it is a valid TCP port, else 47711 (the server's default).
  - No token is sent: the page's `Origin` (`https://melchi45.github.io`) is in the server's default
    allowlist. A refused upgrade is indistinguishable from "no server" in a browser, so both show
    `unavailable`.
  - Each `{type:'device', device}` is converted to the same 7-field summary `socket.ts`'s
    `displayResult()` builds (what FR-1.6 receives) and goes to the table and `#result` exactly as in
    FR-1.6. On open the banner shows `connected-ws`, `#init` is disabled and `#disconnect` enabled.
  - `#init` sends `{"type":"start-discovery"}` (connecting first if needed); `#disconnect` closes the
    socket and shows `disconnected`. A socket that closes on its own (server stopped, host exited)
    shows `unavailable`.
  - Not in the Playwright suite (the flag is never set there); `tools/static-demo-ws-check/check.js`
    checks it end to end against a static-demo build (TC-107).

## FR-2: Discovery result panel

- **FR-2.1**: `#datatable_search` filters `dataSet` case-insensitively (substring match against any
  cell) and re-renders the active view (table and/or topology per FR-2.3).
- **FR-2.2**: Table column headers sort `dataSet` ascending/descending (toggling on repeat clicks of
  the same column); `#datatable_info` reports "Showing X to Y of Z entries (filtered from N)".
- **FR-2.3**: `#discovery_view_type` toggles between the table and the Star Topology view (full
  grouping/search-drilldown spec: `docs/star-topology/`).
- **FR-2.4**: `addDiscoveredDeviceRow()` dedupes by IP and appends to `dataSet`; called from the
  `discover` window `CustomEvent`, and (extension-only) `chrome.runtime.onMessage`
  `wisenet-discover-result` plus a one-time known-devices catch-up on load.
- **FR-2.7** (`src/shared-v2/`-only, extension target, v2.82): every `wisenet-discover-result` runtime
  message, and every device in the on-load known-devices catch-up, also appends
  `JSON.stringify(result)` as one line to `#result` (`helpers.ts`'s `appendDiscoveryLogLine()`), the
  same line the nodejs target's `socket.ts` `displayResult()` writes itself. It goes through
  `appendLogPanelLine()`, so FR-12.7's ceiling, the log archive and sticky-scroll apply. Lines are
  logged for every result, not only new IPs (same as the nodejs target). The nodejs `discover` event
  does not append (socket.ts already wrote the line).
- **FR-2.11** (`src/shared-v2/`-only, v3.18): **Export CSV.** `#discovery_export_csv` in the list's
  toolbar downloads `wisenet-discovery-YYYYMMDD-HHmmss.csv` (PC's local time):
  - The rows are the ones the list shows: FR-2.1's search filter and FR-2.2's sort, in the table and
    in Star Topology alike. It is disabled while no row is listed.
  - The toolbar wraps on a narrow page, so the button stays inside the panel.
  - The columns are the table's six, with its header text. The model is the Name column (devices
    answer with the model as their name). Firmware is not in a discovery reply; it needs a SUNAPI
    connection (FR-2.15).
  - UTF-8 with a BOM, CRLF line ends, RFC 4180 quoting. A cell starting with `=`, `+`, `-`, `@`, tab or
    CR gets a leading `'`, because device names come from the network and a spreadsheet would run
    them as formulas.
- **FR-2.12** (`src/shared-v2/`-only, v3.19): **List checks.** Badges next to the device name:
  - **New**: the MAC is not in the previous list, and that list has a device in the same /24. A known
    MAC on another IP is not new. Without a previous list, nothing is.
  - **IP conflict**: another MAC answered with the same IP within 60 s. The tooltip names it. The row
    stays the first device's (FR-2.4 dedupes by IP).
  - **Default IP**: 192.168.1.100, the address a device falls back to without a DHCP server.
  - Below the list, `#discovery_missing` names the devices of the previous list that have not answered,
    10 s after the first answer, and only in /24s where something answered.
  - The "previous list" is what this browser saw the last time the page was open
    (`localStorage['wisenet-discovery-devices']`: name, IP, MAC; at most 2,000). It is replaced 10 s
    after the first answer, per /24, so other sites' lists are kept.
  - Star Topology adds the badge texts to the node tooltip and a red border on a conflict.
  - **Other subnet** (v3.20): the device is in none of the PC's IPv4 subnets. The native host and the
    example server decide it (`src/sunapi/localSubnet.ts`) and send only `outsideSubnet: true` with the
    device; the page never gets the PC's addresses. No badge when it can't be told.
  - **No password** (v3.25): the device tells in its discovery reply that no password is set. Only an extended
    reply (nMode 12) has this. A device that sends base replies gets no badge, and a base reply never clears one.
- **FR-2.13** (`src/shared-v2/`-only, v3.20): **Saved devices.** The ☆ button of a row saves the device
  with an optional site and note; **Add device** adds one by hand (name, IP, port, protocol, site,
  note), for devices discovery can't reach.
  - Saved devices are always listed. One that has not answered is dimmed with a **Not found** badge and
    can be connected like any other row. Its own answer replaces it, also from a new IP (same MAC).
  - The site is a badge (tooltip: the note), a filter (**Site**, shown once a device is saved: all,
    saved, or one site), a Star Topology grouping, and part of the search.
  - Stored in `localStorage['wisenet-saved-devices']`, at most 5,000, never with credentials. **Export
    list** / **Import list** move them between PCs as JSON; importing adds to the list and replaces
    entries for the same device (MAC, or IP when a MAC is unknown).
- **FR-2.14** (v3.22): **Installation report.** `#discovery_report` saves the visible rows (search, Site filter
  and sort applied, like FR-2.11) as `wisenet-report-YYYYMMDD-HHmmss.html`, in the page's language.
  - Per device: name, IP, MAC, protocol and port, model, firmware, serial number, site, checks, note. Checks
    are the FR-2.12/FR-2.13 badges except "New" and the site; a line above the table counts the devices with one.
  - Model, firmware and serial number are there only for devices that were connected or checked (FR-2.15) while the
    page was open.
    They are matched by MAC, and by IP only when a MAC is unknown. They are not stored.
  - The file is self-contained, has no script, and its CSP allows none: names come from the network. It prints
    on A4 landscape, so the browser's print dialog makes the PDF.
  - **Security checks** (v3.25, ROADMAP F26). Besides the badges, Checks lists two problems that the list does not mark:
    - **Unencrypted web access (HTTP)**: the device's extended reply says that its web page uses HTTP. Not a badge,
      because many sites use HTTP on purpose. Not shown when the device didn't tell.
    - **Older firmware than the same model here**: a device of the same model in the same report runs a newer one,
      compared number by number. Released versions are not known to the page.
    - No grade. A line under the table names the checks and says that an empty cell does not mean secure.
  - **Snapshot** (v3.34): a column with a picture, for devices checked with **Snapshot** (FR-2.15) while the page was open. No
    column when there is none. The pictures are inside the file; its CSP allows images from `data:` only.
  - Never credentials.
- **FR-2.15** (v3.24, extension only): **Batch device check.** `#discovery_check` opens a dialog with the visible rows
  (as FR-2.11). The user selects devices, types one user name and password, and gets a table: result, model, firmware,
  serial number, storage, recording setup, clock.
  - Hidden on a web page: a browser can't reach the cameras from there. All requests go through the native host, which
    talks only to private addresses.
  - Read only: `system.cgi` `deviceinfo`, `storageinfo` and `date`, `recording.cgi` `general`, all `action=view`.
  - Nothing is selected at first, because a check signs in to every selected device.
  - **One login per device and run.** `deviceinfo` goes first and alone; after 401 or 490 nothing else is asked. Nothing is
    retried. Afterwards only devices that answered 401 stay selected and the password field is emptied, so another
    password can be tried for them. Locked devices (490) are not kept selected.
  - At most 4 devices at a time, and 10 s per device for all its requests together. **Stop** and closing the dialog end
    the run; no other device is asked.
  - Results: OK, Authentication failed (401), Account locked (490), No answer (tooltip: the host's reason), Failed (HTTP
    status), Stopped. An item the device doesn't have is "Not available"; the others are still shown.
  - Storage: type, percent used and the device's own status, for enabled storages. Recording: the **setup** per channel
    (normal / event); it does not say that the device is recording now. Clock: device minus PC, from UTC, and the
    device's sync type.
  - The password is kept only in its field while the dialog is open, unless **Remember the account** is on (v3.35:
    [`saved-accounts`](../saved-accounts/SRS.md) FR-1). With an empty password each device's saved account is used. The answer to `storageinfo` has a network
    storage's account in it: only the fields above are read, and no answer is logged.
  - **Snapshot** (v3.34, ROADMAP F15): `#device_check_snapshot`, off at first, because a picture shows the site to everyone who
    gets the report. `video.cgi?msubmenu=snapshot&action=view` goes last, only to a device whose login worked, with 10 s of its own.
    - The page draws it again at most 480 px wide (JPEG) and keeps only that, in memory. Never stored. It stays when the same
      device (serial number) is connected later in the page, and a failed new one does not remove it.
    - The last column shows it, or "Not available" / "No answer". A native host registered from an older folder can't pass pictures
      on: the cell says to run `install-host`. A multi-channel camera gives the picture it chooses; no channel is asked for.
    - Not in the CSV.
  - **Sorting** (v3.41): a click on a heading, except Snapshot, sorts by that column, a second one the other way round. IP addresses go by
    number, clocks by time. Devices without a value there are last both ways. Results that come in later do not move the rows. The
    dialog opens in the list's order.
  - **Export CSV**: `wisenet-device-check-YYYYMMDD-HHmmss.csv`, the checked devices with their MAC, in the table's order; cell rules of FR-2.11.
- **FR-2.16** (v3.26, extension only): **Network test.** `#device_check_network` in the FR-2.15 dialog tests the selected
  devices without a login, so no password is needed and they stay selected.
  - Ports: HTTP 80, HTTPS 443, RTSP 554, and the port the device is listed with when it is another one.
  - Per port: the time to connect (middle of three), **Closed** (refused), or **No answer** (3 s). One "No answer" when
    all ports are silent: the device is off, in another network, or behind a firewall.
  - The native host connects and closes; it sends nothing. Its `tcpProbe` command takes private addresses only, at most
    8 ports. At most 4 devices at a time; **Stop** and closing work as in FR-2.15.
  - A native host registered from an older folder doesn't know the command. The cell then says to run `install-host`.
  - The column is part of **Export CSV**. Bandwidth per stream is not measured (ROADMAP F25).
- **FR-2.17** (v3.27): **Camera tour.** `#discovery_tour` shows the live video of the visible rows (search, Site filter and
  sort applied) one after another, and starts again after the last one. The list is taken when the tour starts.
  - Each camera is connected like its row's Connect button (FR-4.12.4), with its saved account (v3.35) or the user
    and password of the connection card. Playback is switched to Live first.
  - `#tour_interval`: 5, 10 (default), 20, 30 or 60 s per camera, counted from its first video, kept in
    `localStorage['wisenet-tour-interval']`. A camera without video after 20 s is passed over.
  - **A camera that answers 401 or 490 is left out for the rest of the tour**, because another attempt in every round
    would lock its account. `#tour_status` shows how many. Other failures stay on screen for 3 s; those cameras are
    tried again in the next round. When only one camera is left, it stays on without reconnecting.
  - The tour ends with the button; when the user takes over (Connect, Disconnect, Play, Stop, Pause, Live/Playback, or another
    device); when the user name or password is missing; and when every camera refused the login.
  - No message dialog opens while the tour runs: nobody may be there to close it. The connection card's status line
    gives the reason of a failure, and the text goes to the browser console.
  - It does not add to the recent devices (FR-4.12.4). One player: every change reconnects, so there is a short gap.
- **FR-2.18** (v3.28): **Multi-camera view, 2×2 or 3×3.** `#discovery_multi` opens the dialog `#multi_view_modal` with the live video of
  the first four visible rows (search, Site filter and sort applied). The list is taken when it opens. Live only.
  - v3.29: with more than four rows, `#multi_view_previous` / `#multi_view_next` show the other pages of four. A change of
    page closes the streams of the page that was shown. A camera that refused the login is not asked again when its page
    comes back; closing the dialog forgets that.
  - **3×3** (v3.36): `#multi_view_layout` in the dialog switches between four and nine cameras per page; 2×2 at first, kept in
    `localStorage['wisenet-multi-view-tiles']`. A switch shows the page that has the first camera shown on it. Cameras on both pages go
    on without a new login. A window up to 600 px wide always has four, in one column, and no choice.
  - **Chosen cameras** (v3.50): `#multi_view_choose` opens a list of the listed cameras with a checkbox each and Select all, ticked as shown.
    **Show chosen cameras** applies it at once: a camera that was on the page already goes on without a new login. With a choice, the pages
    and the count are of the chosen cameras. Kept in `localStorage['wisenet-multi-view-cameras']` by MAC address (without one, by IP address).
    All ticked is no choice, so a camera that is found later shows too; so is a choice with none of the listed cameras. A chosen camera
    that is not listed now stays chosen.
  - The dialog is as large as the window height allows, for both layouts.
  - Each tile has its own `<rtsp-over-websocket>` and its own SUNAPI login, with its saved account (v3.35) or the
    user and password of the connection card, the card's Device Type, and the address, port and scheme that the row's Connect button would use. An HTTPS camera goes through
    the native host in the extension; an HTTP one logs in as in FR-4.13. Channel 1.
  - Stream profile: the largest picture up to 800 px wide, otherwise the smallest; for the same size H.264, then H.265,
    then MJPEG. The camera's settings are not changed. `H.264` when the profiles cannot be read.
  - **A camera that refuses the login (SUNAPI 401 or 490, or the same two from the stream) is not asked again**: its tile
    says so and has no button. Unreachable, or no video for 20 s (also after a lost stream, which the player reconnects by
    itself until then): the tile closes its connection and shows **Try again**.
  - v3.32: a tile counts as playing from its first picture (`timestamp` event), not from the answer to RTSP PLAY. A device
    without video, such as an I/O box, therefore ends as "No video received" and not as a black playing tile.
  - Without a user name or password, and without a saved account in the list, it does not open; the connection card names the field (FR-4.12.5).
  - Opening it ends a camera tour. The page's own player, connection card and recent devices are not touched: a stream that
    plays there goes on. Closing the dialog closes every tile's stream and login.
  - **Record** (v3.58, extension only): [`docs/recording/`](../recording/SRS.md) FR-6. While it records, page, choice and layout are locked, and a
    tile that failed is tried again every 30 s, but not after a refused login.
- **FR-2.19** (v3.51, in the list since v3.53, extension only): **Other ONVIF devices** in the discovery list. ⚙️ → **Also search for cameras of
  other vendors (ONVIF)**, off by default (`chrome.storage.local` `onvifDiscovery`). Applies at once.
  - The native host asks by WS-Discovery (multicast `239.255.255.250:3702`, on every IPv4 network of the PC) when discovery starts, with each
    new broadcast, and once a minute. IPv4 only, and only as far as the multicast reaches: normally one network.
  - Shown in the table and in Star Topology (a diamond), sorted, searched (also by "ONVIF" and the model) and exported to CSV with the Wisenet
    cameras. An **ONVIF** badge marks them, with the model in its title. ONVIF tells no MAC address. Name and model are shown as text. The
    address is the one that the answer came from; an address inside the answer only gives the port and the scheme, when it is of the same IP address.
  - **Nothing signs in to them by itself**, because the account is the one for Wisenet cameras. A row has the button for its live video (since v3.93, [`docs/onvif-live/`](../onvif-live/SRS.md)) and the web page button; a click or double-click
    does nothing. Connect, Check devices, the tour, the multi-camera view, the report and the saved accounts never have them, and those buttons are
    disabled when the list shows nothing else.
  - The line below the list tells how many there are. The same answer again does not redraw the list, so the selected row stays.
  - A device whose IP address is in the discovery list is left out: Wisenet cameras answer both searches.
  - A native host from before this version cannot do it; the section then asks to run `install-host` again.
- **FR-2.20** (v3.52, extension only): **Search IP range** (`#discovery_ip_range` beside Add device, dialog `#ip_range_modal`) finds cameras in
  networks that the discovery broadcast does not reach.
  - First and last IPv4 address, private addresses only (10/8, 172.16/12, 192.168/16), at most 65536 (a /16). The last range is kept
    (`localStorage` `wisenet-ip-range`). Only the user starts a search; it never repeats by itself.
  - Each address is asked on ports 80 and 443, 64 at a time. On an open port the SUNAPI address for the device information is requested
    **without an account**, HTTP first. A `401` with a Digest challenge makes the address a possible camera; the row shows the realm as text.
  - An address without a device takes 3 s, so 1000 empty addresses take about 50 s and a /16 about 50 minutes. Progress is shown; Stop and
    closing the dialog end every request (own native host process).
  - **Nothing is ticked or added by itself**: another vendor's device can answer in the same way, and other functions sign in to listed
    devices. Ticked ones become saved devices (FR-2.13). An address that the list has already is only counted.
  - Not found: a camera on other ports, and one that does not ask for a login (for example without a password yet).
- **FR-2.21** (v3.67, extension only): **Device status** (`#discovery_status` beside Check devices, dialog `#site_status_modal`) reads the visible
  devices that have a [saved account](../saved-accounts/SRS.md) when it opens and then every 1, 5 (default), 10 or 30 minutes while it is open
  (`localStorage` `wisenet-status-interval`), or with **Read now**. The list is taken anew each time.
  - The requests and limits of FR-2.15, without snapshots (but see FR-2.30): four at a time, one login per device and round, read only.
  - **State**, the worst first: *not readable* (no answer, login refused, locked, failed), *attention* (a storage whose status is not
    `Active` or `Normal`; a clock more than 60 s off), *OK*. An item that could not be read is no problem by itself.
  - **Since**: when this state was first seen in this dialog; other seconds of a wrong clock are the same state. **Last answer** stays for a
    device that is off. Both start anew when the dialog is opened again; nothing is stored.
  - A refused account is not asked again, but the device stays in the table. After five refusals in a row the round ends and nothing is read
    by itself any more, as in [`saved-accounts`](../saved-accounts/SRS.md) FR-7.
  - Devices without a saved account are only counted.
  - **Not shown**: uptime, and whether a device records at this moment. The requests for them are not known; the column has the setup.
- **FR-2.22** (v3.68): **Bandwidth per stream.** After the name of each camera in the multi-camera view (FR-2.18) and of each channel in the channel
  grid (FR-5.5), and in the bar of the multi-camera view for all together (`#multi_view_rate`, from two streams on).
  - What the player's connection received: video, sound, metadata and RTSP (`statistics` with `type: 'recv'`, player 1.1.27). So it is more than the bitrate of the profile.
  - The mean of the last 10 seconds, because a key frame makes one second far larger. In kbps or Mbps (1 Mbps = 1,000,000 bits).
  - Empty before the first second and after the stream ended. The page's own player has it in its statistics panel.
- **FR-2.23** (v3.69): **Channels of a recorder.** A device that says in the discovery that it is a recorder (`nModelType` 3), or whose name is that of a Wisenet one (`XRN-`, `PRN-`,
  `QRN-`, `SRN-`, `HRX-`, `SRD-`, `TRM-` and a number; for saved devices and short answers), has a button that opens a line with its channels below it.
  - Read when it is opened, with one login: the saved account, else the connection card's. `attributes.cgi` tells the number, `media.cgi` `videosource` the names.
    A refused login is not repeated by itself; opened again after closing, the recorder is asked again. Without an account nothing is asked.
  - A click on a channel selects the row, sets Device Type NVR and the channel, connects and plays it Live. In the Star Topology the channels of an opened recorder hang on it.
  - **Device Type**: selecting a recorder sets NVR. The next row that is not one sets Camera and channel 1 again, unless the user chose the type.
  - A channel without a camera is listed too: which ones have one is not read.
  - **Not checked with a real recorder**, neither the answers nor the RTSP address of the player.
- **FR-2.24** (v3.70, extension only): **Set time.** The first change of a device's setting (ROADMAP F14). **Check devices → Set time…** is enabled when a selected device accepted
  the login in this dialog and told its clock; only those are in the new dialog, with the account that worked.
  - Two choices: **NTP servers** (up to 5 names or IP addresses), or **the time of this PC, once**, which switches NTP off. The time zone of the device is never changed.
  - **Confirmation, also for the settings to come:** a table with each device, its present and its new setting; the checkbox *I checked the devices and the new setting*, which any edit
    unticks; a button with the number of devices. Nothing is sent before that. The dialog says that recordings around the change can overlap or have a gap.
  - **One device after the other**, so that Stop leaves the rest unchanged; the one in progress is finished. Each change is sent **once**, never again by itself.
  - A device that says OK is asked again, up to three times. Results: changed, already set, still another setting, refused (with the code), sent with an unknown result, not possible, no answer, stopped.
  - **Not checked with a real device.** The parameters come from two public projects, see DESIGN.md.
- **FR-2.25** (v3.71, extension only): **Video settings.** Changes codec (H.264, H.265), resolution, frame rate or bitrate of one video profile on several cameras (ROADMAP F23).
  **Check devices → Video settings…** takes the selected devices that accepted the login, except recorders. The confirmation, the order, Stop and the results are those of FR-2.24.
  - The profiles of all of them are read first. The user chooses one **by its name**, with the number of cameras that have it, as its number differs by model. Every channel with that profile
    is a row; a camera without it is listed as *No such profile* and left alone.
  - Fields left empty stay as they are and are not sent. Resolutions that the cameras use now are offered; another can be typed. What a camera can do is not asked: it refuses the rest.
  - The result has the values that the camera tells afterwards, as a new codec can bring another bitrate. It is asked for up to ten seconds.
  - After a refused login (401, 490) the other channels of that camera are left out.
  - The dialog says that the video of the profile stops for a moment and recordings can have a gap.
  - **Not checked with a real camera.** Not here: adding or removing profiles, bitrate control, GOP length, WiseStream, and which profile is recorded.
- **FR-2.30** (v3.81, extension only): **Check the pictures** (`#site_status_pictures` in "Device status", off at first, kept in `localStorage` `wisenet-status-pictures`). Each round of FR-2.21 then also takes a snapshot of channel 1 of each device, and the table shows it with what is wrong, which
  counts as *attention*:
  - *black*, or *empty or covered*: nearly all of the picture is alike. The time that a camera writes into it does not hide that.
  - *frozen*: exactly the same pixels as in a snapshot at least 30 seconds older. A camera that goes on writing the time into a picture that stands still is not found.
  - *blurred*: a third of the sharpness of the reference, or without one a strong blur. Not told of a dark picture, whose noise looks sharp.
  - *another view than the reference*: the edges run in other directions. Found from about 6% of the width or a zoom of 1.1 on; people in front, darkness, gray pictures and 2 to 4% of shaking are not.
  - **Accept** takes the present picture as the reference of the device, **Accept all without a reference** those of all without a problem. Kept in `localStorage` `wisenet-picture-references` by MAC address, 500 at most: an outline of 80 cells in width with direction and strength of the edges. No picture is
    kept or sent. A snapshot that can't be read is no problem by itself.
- **FR-2.31** (v3.83, extension only): **Outages** (`#discovery_outages`) opens `#outage_modal`: when cameras stopped and began to answer, in the last 24 hours, 7, 30, 90 or 365 days.
  - **Keep the history** (`#outage_keep`, `chrome.storage.local` `outageHistory`, off at first). The native host then searches once a minute while the browser runs, also with this window closed, and keeps the history in `outages.json` in its data folder, readable by this user only, for 400 days. It needs the automatic discovery.
  - An outage is three searches in a row without an answer, and at least two minutes. Its time begins with the last answer.
  - **Time in which nothing was watched is not counted and is no outage**: browser closed, PC asleep (a pause of more than 4 minutes), or no device answers at all, which is the PC's own network. An outage that reaches the edge of watched time says *before* or *or later*. A device of another network than the watched one is not missed.
  - Per camera: available (watched time without outage, never rounded up to 100%), outages, outage time, the longest, and whether it does not answer now; the worst first. Below, each outage and each changed address, newest first (300 rows shown; the files have all).
  - **Export CSV** saves the outages and changed addresses; **Report** saves both tables as one HTML file without scripts, in the page's language. **Delete the history** asks first and deletes the file.
  - A native host that is older says so in the dialog.
- **FR-2.32** (v3.84): **Floor plan** (`#discovery_plan`) opens `#plan_modal`: cameras on a picture of the building.
  - **Add a picture…** takes what the browser can show (PNG, JPEG, WebP, SVG). It is drawn again, at most 2000 pixels wide or high and on white, so no script or hidden data of the file is kept. Up to 100 plans, one for each floor or site, chosen in `#plan_select`; the last shown one is shown first.
  - **Arrange** (on for a new plan, else off): choose a camera of the list and click its place; the next one is then ready. A placed one is dragged, moved by the arrow keys, or taken off (button or Delete). The plan's name and deleting it are here too. Each change is kept at once.
  - A camera is on a plan once, by MAC address, or by IP address when that is unknown. Its name and address follow the discovery list.
  - **State**: green ✓, amber !, red ✕, gray ? with the problems in its title, read as FR-2.21 does while the dialog is open, with its interval and its choice of pictures. Without a saved account, and outside the extension, it is gray.
  - Without **Arrange**, a click closes the dialog and plays the camera Live, as its row does. One that the list does not show now is told.
  - Plans are kept in this browser (IndexedDB `wisenet-floor-plans`). **Export plans** / **Import plans** is one JSON file of all; the same plan is replaced. It has names, addresses and the pictures, never an account.
- **FR-2.33** (v3.85): **Checklist** (`#discovery_checklist`) opens `#checklist_modal`: for each camera that the list shows, View, Focus, Recording, Time and Network are open, OK or a problem, with a note.
  - A mark keeps the name in **Checked by** (kept for the next time) and the time. A camera is complete when all five are OK.
  - **Recording, Time and Network are filled in from "Check devices"** (FR-2.15, while the page is open) where nobody marked them, and follow its later results: it answers or not; the clock differs by more than a minute or not; the storage has a problem, or works and recording is set. A camera without storage or without recording is left open: a recorder may record it.
  - The picture of a check with **Snapshot** is shown, to judge view and focus.
  - The installation report (FR-2.14) gets a **Checklist** column, its notes and a line with the number of complete cameras, as soon as somebody marked or noted something for a camera in it. What only the device check filled in does not count.
  - Kept in `localStorage` `wisenet-checklists`, by MAC address, or by IP address when that is unknown. **Clear all marks** is for the cameras shown, after a question.
- **FR-2.29** (v3.80, extension only): **Standard settings** (`#device_check_standard` in "Check devices"). One standard for all cameras: NTP servers, and up to 4 video profiles by name with codec, resolution, frame rate and bitrate. An empty field is not compared. It can be typed or taken
  from one of the selected devices (its first channel, H.264 and H.265 profiles), and is kept in `localStorage` `wisenet-standard-settings`, without accounts or addresses of cameras.
  The table shows what differs on the selected devices that accepted the login, a profile on every channel that has it; capital letters in its name don't count. A device without the profile is told and left alone. After the confirmation of FR-2.24, which every edit takes away, only what
  differs is sent, one device after the other; with a new codec also the other values of the standard. Recorders: only the NTP servers.
- **FR-2.28** (v3.79, extension only): **Compatibility check** (`#device_check_compat` in "Check devices", with one selected device that accepted the login). Asks the device for what this program reads, one request after the other and each as it is asked elsewhere: model and firmware, clock,
  storage, recording setup, video profiles, snapshot, event status, list of functions (`attributes.cgi`), fisheye lens. Only `view` and `check` requests. Each is told as OK, in part (with the missing fields), in an unknown form, failed or no answer; the fisheye lens counts only where there is one.
  After a refused login (401, 490), or no answer to the first, nothing more is asked.
  **The report** is shown first and can then be saved as JSON, to pass it on. It has the version of this program, model, firmware and the shape of each answer: names of fields and the kind of each value. Values only of codec, resolution, frame rate, bitrate, kind of clock, recording modes, kind and state
  of a storage and numbers of channels and profiles, and not when they look like an address. No address, serial number, name, account or picture. Not checked: live video, Playback, and what the setting dialogs send.
- **FR-2.27** (v3.78, extension only): **Storage calculator** (`#device_check_storage` in "Check devices"). For the selected devices that accepted the login it reads the video profiles, as FR-2.25, and shows one stream per channel: the profile with the highest bitrate, or one
  chosen by its name. From hours per day, days to keep and the size of a disk it tells GB per day, the space for these days and the days that fit. Other cameras can be added as a number with a bitrate, so it also works without a login. Streams without a known bitrate are counted
  separately. 1 GB is 1000 MB, as on the label of a disk. Nothing is changed on a device. Not in it: what a file system or a recorder keeps for itself, sound and metadata.
- **FR-2.26** (v3.72, extension only): **Back up and restore.** **Check devices → Back up…** reads the NTP servers and the video profiles of the selected devices that accepted the login (ROADMAP F18);
  of a recorder only the time. The confirmation, the order, Stop and the results are those of FR-2.24.
  - **Save to file**: `wisenet-settings-YYYYMMDD-HHmmss.json` with name, IP address, MAC address, model, sync type, NTP servers and profiles of each device that answered. No accounts and no other settings;
    the dialog says so.
  - **Compare with a file…** lists each difference as a row with the present value and that of the file. Only these are set back, and of a profile only the fields that differ, but all of them with another codec.
  - A device is found by its MAC address, else by the same IP address and model when the old device is not among the selected ones (a replacement); the line below tells how many were found that way.
  - Listed, but not set back: a profile that the device does not have, or has twice without the same number; a file with *Manual* where the device uses NTP; a value that FR-2.24 and FR-2.25 would refuse.
    Every value of the file is checked by the rules of those two before it goes into a request.
  - **Not checked with a real device.** Not here: a full backup by the device itself (`configbackup`, `configrestore`), adding profiles, and restoring to another model.
- **FR-2.5**: Selecting a device (table row click or topology leaf click) calls
  `applyDiscoveredDeviceSelection(row)` — full existing spec:
  [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §1. Not re-specified here.
- **FR-2.6** (`src/shared-v2/` only, revised — see DESIGN.md's "FR-2.6: Dynamic split layout" and
  "Deviations from legacy behavior"): `#container` continuously reflows between a row split (video
  `#video-panel` left, Control UI `#control-panel` right) and a column split (video top, Control UI
  bottom) based on `#container`'s own live aspect ratio (landscape → row, portrait → column),
  re-evaluated via `ResizeObserver` at any size — not a fixed viewport-width breakpoint.
  `src/shared/window.html` keeps the original fixed 30/70 desktop split + separate `<=768px`
  stacked-breakpoint behavior (and the original `#left_panel`/`#right_panel` ids —
  `#video-panel`/`#control-panel` is a `src/shared-v2/`-only rename), completely unaffected. The
  `<rtsp-over-websocket>` element MUST NOT stretch to fill `#video-panel` — it sizes to its own
  aspect ratio (a `16/9` placeholder before any stream connects, then the real stream's own reported
  resolution once known) and is positioned within `#video-panel`'s available space: vertically
  centered in row mode, anchored to the top in column mode.
  - **Row mode**: `#drag` resizes the split by dragging horizontally, clamped to `[10%, 90%]` of
    `#container`'s width, remembered independently as `state.rowSplitRatio` (default 30%) across
    orientation switches, and persisted to `localStorage` (`wisenet-row-split-ratio`) on drag end,
    restored on the next page load — a UI-convenience preference, not a functional setting, so plain
    `localStorage` is used (not `chrome.storage.local` + a server `/settings` endpoint, the pattern
    `#auto_discovery_toggle` uses because that one drives real background behavior in both dist
    targets — this ratio never leaves `window.html` itself). Requested directly by the user.
  - **Column mode**: `#video-panel` MUST be sized to exactly the video's own rendered height (never
    more, never less) so `#control-panel` always sits flush against it with no gap and `#video-panel`
    never needs its own internal scrollbar. There is no user-adjustable ratio for this axis — `#drag`
    is hidden in column mode. If the video's own height genuinely exceeds the available viewport
    space, `#container` itself becomes the scrolling region (not `html`/`body`, and not a second,
    nested scrollbar on `#video-panel`) so the video stays reachable rather than being clipped.

- **FR-2.8** (`src/shared-v2/`-only, v2.87): **log dock.** Requested directly by the user: the four log
  panels made `#control-panel` far too long, while row mode left unused space around the video.
  - `#stage` wraps `#video-panel`, `#log_dock_drag` and `#log_dock`. It is the left column in row mode
    (FR-2.6's drag-adjustable `flex-basis` now applies to `#stage`, persisted under the same
    `wisenet-row-split-ratio` key) and the top block in column mode (video, then dock, then
    `#control-panel`).
  - The four FR-12 `<details>` (same ids, same contents, still mounted by `mountDisclosure()`) live in
    `#log_dock .log-dock-tabs`, with `name="log-dock"`, so at most one is open. Their `<summary>`s
    form a wrapping tab row and stay visible and clickable whichever panel is open. All closed by
    default (as before); then the dock is only the tab row and `#log_dock_drag` is hidden.
  - An open panel's content fills the dock below the tab row; its textarea takes the remaining height.
  - Dock height: until the user drags `#log_dock_drag`, the height the width-limited video leaves in
    `#stage` (at least 320 px; 320 px in column mode). After a drag, the dragged height, persisted under
    `wisenet-log-dock-height`. Always at least 160 px, and in row mode it leaves the video at least
    160 px (column mode: at most 80% of the viewport).
  - Row mode fits the video into `#video-panel`'s remaining box: the largest box of the stream's aspect
    ratio (`--video-aspect`, set by `onResize()`; 16:9 before a stream) that fits both its width and
    its height. The box still matches the video exactly (no letterbox).
  - A closed tab shows a badge with the number of lines appended since it was last open (`999+` cap);
    opening it clears the badge. Every panel's count comes from `appendLogPanelLine()` (since FR-12.10
    also `#result`'s).
- **FR-2.9** (`src/shared-v2/`-only, v2.99): **Playback timeline dock.** Step 3 of FR-7.9's layout plan,
  requested directly by the user: the timeline belongs next to the video it scrubs, not in the Video tab.
  1. `#playback_dock` sits in `#stage` between `#video-panel` and `#log_dock_drag` and holds `#timeline`
     (FR-7.6; id, mounting and every caller unchanged). It is still a sibling of `#playback_control` and
     `#playback_control_calendar`, so neither panel's `display:none` hides it.
  2. Shown only in Playback with SUNAPI On — the same condition as `#playback-calendar-timeline`, set in
     `updatePlaybackSunapiUIVisibility()`. Inside it, `#timeline`'s own show/hide (hidden until the first
     search, FR-7.8.6) is unchanged; a hidden `#timeline` leaves no gap.
  3. Row mode: its height comes out of the video's (`#video-panel` still fits the video into what is
     left, FR-2.8); at most half of `#stage`, scrolling beyond. Column mode: content-sized, no cap.
  4. FR-2.8's dock height subtracts it: the automatic height is `#stage` minus the width-limited video
     minus `#playback_dock`, and the clamp leaves the video 160 px after both docks. Re-applied when it
     appears, disappears or changes height.
  5. Being outside `#control-panel`, it shows whichever control tab is open.
  6. The narrow column is why event-timeline FR-20 exists (axis intervals by width, narrow layout by the
     widget's own width).
- **FR-2.10** (`src/shared-v2/`-only, v3.00): **Playback widens the left column.** Requested directly by the
  user: at the default 30% split, FR-2.9's timeline got ~370 px at 1280×720.
  1. Row mode only. While `#playback_dock` is shown (FR-2.9's condition: Playback with SUNAPI On),
     `#stage`'s `flex-basis` is the **Playback ratio**; otherwise FR-2.6's **Live ratio** as before.
  2. The Playback ratio is the one the user last dragged to during Playback (localStorage
     `wisenet-row-split-ratio-playback`), or, before any such drag, `max(Live ratio, 50%)` — Playback never
     narrows the column.
  3. A `#drag` drag changes and persists the ratio in effect: during Playback the Playback ratio, otherwise
     the Live ratio (`wisenet-row-split-ratio`, unchanged by Playback). Leaving Playback restores the Live
     ratio.
  4. Column mode is unaffected (FR-2.6 has no ratio there).
  5. v3.33: the channel grid (FR-5.5) uses the same ratio while it shows.

- **FR-3.1**: `#player_list_div` (empty in the markup) gets a `<label for="player_list">`
  ("Player List: " — `src/shared/` keeps its "Plyaer" typo; fixed here in v2.89) and a `<select id="player_list">`
  appended to it once at setup, *before* anything else touches `#player_list` — its `change`
  listener (`on_player_select()`) is attached at this same creation step, not separately. One
  `<option>` per `<rtsp-over-websocket>` element found on the page is appended after this; selecting
  a different one calls `on_player_select()` — full existing spec:
  [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §2.
- **FR-3.2**: `#username`/`#password` write the player's `.username`/`.password`; each re-runs
  `initSunapiManager()` if SUNAPI is already on.
- **FR-3.3**: `#statistics` (default checked) writes the player's `.statistics`.
- **FR-3.4**: `#password` is masked (`type="password"`) by default. `#password_toggle` (an
  eye-icon button next to it) flips it to `type="text"`/back on each click, swapping its icon
  and `aria-pressed`/`aria-label` to match; it does not touch `player.password` or trigger
  `initSunapiManager()` — display-only. New-page-only, no `src/shared/` equivalent.

## FR-4: Control panel — Device

- **FR-4.1**: `#device_type` writes player `.device` ("camera"/"nvr").
- **FR-4.2**: `#hostname`/`#port` write player `.hostname`/`.port`; each re-runs SUNAPI init if on.
- **FR-4.3**: `#channel` (plain input, swapped for a `<select>` once SUNAPI populates channels —
  FR-5.1) writes player `.channel`, re-renders the video profile panel from cache immediately
  (FR-5.2), then re-runs SUNAPI init if on.
- **FR-4.4**: `#profile` writes player `.profile_number` if its value parses as an integer,
  otherwise `.profile` (nulling the other field either way).
- **FR-4.5**: The SUNAPI switch (`#use_sunapi_client_checkbox`, `sunapi_toggle`) and the full
  `initSunapiManager()` request chain (attributes → capability gating → video source/profile/policy
  → channel populate → timezone/date info → final player-state sync) — full existing spec:
  [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §3. Not re-specified here.
- **FR-4.6**: Timezone: `#use_gmt` (labeled "GMT:", a `mountSwitch()` segmented Off|On switch as of
  v2.49 — see `docs/switch-component/`, same style as the neighboring `#sunapi_toggle`) enables/
  disables `#timezone` and sets/clears player `.GMT`; `#timezone` writes player `.GMT` directly. On
  page load (`setupDevice()`), `#use_gmt` starts unchecked (Off) and `#timezone` starts disabled
  with its value forced to `'0'` (GMT) rather than relying on option order (the first `<option>` is
  GMT-12:00). The player's own `changetimezone` event (fired by *any* write to player `.GMT`,
  including `changeusegmt()`'s/`changetimezone()`'s own) syncs `#timezone` and, as of an uncommitted
  local fix predating v2.49 (`onchangetimezone()`), force-**checks** `#use_gmt` — previously this
  force-*un*checked it, which combined with `changeusegmt()` writing `player.GMT` on every check
  meant checking `#use_gmt` synchronously triggered `changetimezone` -> `onchangetimezone()` ->
  immediately unchecked itself again, appearing to the user as if the checkbox could never be turned
  on. Once SUNAPI connects successfully and `system.cgi?msubmenu=date&action=view` (via
  `getDateInfo()`) returns a `TimeZoneIndex`, `initSunapiManager()`'s existing handling (unchanged by
  v2.49) sets `#use_gmt` to ON and populates `player.GMT`/`#timezone` from the device's own reported
  offset. `#universaltime_checkbox` ("Coordinate UTC Time") and player `.coordinatedUniversalTime`
  are **removed** (v2.30) — `startTime`/`endTime`/`seekingTime` now normalize unconditionally to
  true UTC at the player's own setter (see `@melchi45/rtsp-over-websocket`'s `MEMORY.md`), making the
  checkbox's manual toggle obsolete.
- **FR-4.7**: The HTTP/HTTPS switch (`#http_type_toggle`) has **two independent** `change` handlers
  on the same radios: one defaults `#port` to 80/443 and re-runs SUNAPI init if on, the other writes
  player `.https`. The player's own `changeprotocol` event syncs the radio `.checked` directly
  (bypassing both handlers, same pattern as device selection). In the extension the player's `changeport`
  event also sets the scheme, but only for the standard ports (v3.21): 443 is HTTPS, 80 is HTTP, any other
  port leaves it as it is, and the switch is written back to player `.https` after a port change. Selecting a discovered device writes player `.https` from its protocol.
- **FR-4.8**: `#native_tls_proxy_field` is hidden entirely outside the extension target; full spec:
  `docs/native-https-proxy/`. Not re-specified here.
- **FR-4.9**: `#is_android` writes player `.android`.
- **FR-4.10 (`src/shared-v2/`-only, v2.5)**: outside the extension, `#http_type_toggle` is locked to
  match `document.location.protocol` (both radios `.disabled = true`, `.checked` set to the matching
  option, and `#port` plus every `<rtsp-over-websocket>`'s `.port`/`.https` set to 443/true or 80/false
  directly — v2.85; it used to call `changehttptype()`/`onchangehttptype()`, which need a selected
  player and none is selected yet at that point) — a page served over `https://` cannot issue `http://` requests at all (mixed-content
  blocking) and there's no reason to deliberately downgrade an `http://` page either, so this isn't
  actually a free choice outside the extension the way FR-4.7 treats it inside one (a
  `chrome-extension://` page has no such scheme to inherit/conflict with). `docs/switch-component/SRS.md`
  FR-12 covers the underlying disabled-radio styling this relies on. Requested directly by the user.
  **v2.7**: `discovery.ts`'s device-selection handler (`applyDiscoveredDeviceSelection()`, FR-2.5)
  was found to silently override this lock — `disabled` only blocks user clicks, not a scripted
  `.checked` assignment, so selecting any discovered device re-synced the radios to *that device's*
  own advertised protocol regardless. Guarded with `if (IS_EXTENSION)` around just the radio-sync
  lines (the native-TLS-proxy checkbox sync on the same lines is unaffected, extension-only anyway).
  Reported directly by the user as the toggle appearing to "reverse" itself. **v2.8**: v2.7 turned out
  incomplete — the real, deeper trigger was one level further down: `applyDiscoveredDeviceSelection()`
  sets `player.port` to the selected device's own port, the player custom element's own "port"
  attribute setter dispatches `'changeport'` as a side effect (regardless of extension/web),
  `playerEvents.ts`'s `onchangeport()` handled that by writing `player.https = (port === 443)`
  unconditionally, and *that* write is what triggers the player's own `'changeprotocol'` event that
  flips the radios via `onchangeprotocol()` (device.ts) — one hop removed from anything v2.7 touched.
  Fixed by also guarding `onchangeport()`'s `.https =` write with `IS_EXTENSION` (this is the real fix
  — it keeps the *actual* connection scheme consistent with the lock, not just the radios' visual
  state) and, as defense-in-depth, `onchangeprotocol()` itself. Reported directly by the user with an
  exact repro (`http://localhost:8080`, selecting a discovered `https://.../index.htm` camera on port
  443 flipped the toggle to HTTPS despite v2.7). **v2.9**: `#port`/`player.port` extended the same
  lock — in the extension, selecting a device still defaults `#port` to that device's own advertised
  port (`row_data[3]`, unchanged); outside it, `applyDiscoveredDeviceSelection()` now defaults it to
  `'80'`/`'443'` matching the locked scheme instead, so a device on a non-standard port never leaves
  `player.port` inconsistent with the locked HTTP/HTTPS choice. Requested directly by the user.
- **FR-4.11 (`src/shared-v2/`-only, v2.75, revised v2.76)**: every connection-target change — FR-2.5's
  device selection, FR-4.1 `#device_type`, FR-4.2 `#hostname`/`#port`, FR-4.3 `#channel`, FR-4.4/FR-5.3
  `#profile` (incl. a profile-list row click), FR-4.7's HTTP/HTTPS radios, FR-3.2 `#username`/
  `#password` (only when the value actually changed, FR-15.5) — goes through `connectionChange.ts`'s
  `applyConnectionTargetChange(mutate, {reinitSunapi})`, which MUST, in order:
  1. stop the stream if it is Playing or Paused;
  2. set the element's internal `player` (`StreamPlayer`) to `null`, so the next `play()` builds a fresh
     one — `RTSPOverWebSocket.play()` only constructs it when null, and its constructor captures the
     sunapiClient (RTSP digest answers come from *that* client's device via
     `security.cgi?msubmenu=digestauth`) and `transportFactory` in effect at that moment;
     `element.sunapiClient = null` alone does not discard it;
  3. apply the caller's own writes (`mutate`);
  4. re-run `initSunapiManager()` if `reinitSunapi` and SUNAPI is On (`false` for `#profile`/
     `#device_type`, and for FR-2.5, which still turns SUNAPI Off itself as before — since v2.77 by
     calling the switch's own `on_change_use_sunapi_client()` Off branch, so the previous device's SIP
     poll/Early Fire poll stop and the Channel/Profile widgets + Video Source list are cleared, instead
     of only `player.sunapiClient = null`).
  It MUST NOT play again by itself: the stream stays stopped until the user presses Play, which then
  connects with the new values (explicit user decision, v2.76 — v2.75 auto-restarted a Live stream).
  Additionally, `initSunapiManager()` called while `state.sunapiInitInFlight` (FR-15.5) no longer
  silently returns: it sets `state.sunapiInitRerunRequested`, and the running chain's end
  (`settleSunapiInit()`) runs exactly one more chain against the current fields (re-checking SUNAPI On
  if the old-target chain had failed).
  Play pressed while a chain is in flight (v3.23) MUST NOT start a stream yet: the chain ends by assigning
  `player.sunapiClient`, which stops and discards the element's `StreamPlayer`. `play()` records it in
  `state.playAfterSunapiInit`, disables Play and enables Stop; the stream starts once, when the chain
  succeeds. Stop, Disconnect, another connection-target change, turning SUNAPI Off or a failed chain
  cancels it. TC-120. When the player refuses the waiting Play at once (v3.49), no `statechange` follows, so Play MUST be enabled and Stop
  disabled again. TC-133.
- **FR-4.12 (`src/shared-v2/`-only, v2.89): Control panel layout.** Requested directly by the user.
  Every existing control keeps its id and behavior; only its place changes.
  - **FR-4.12.1 Connection card** (`#device.connect-card`, top of Control): `#hostname`, `#port`,
    `#http_type_toggle`, `#username`/`#password`, `#native_tls_proxy_field`, and two new buttons.
    - `#camera_connect` turns the SUNAPI switch On (or, if already On, re-runs
      `initSunapiManager()`); when that chain succeeds it starts Play once (FR-6.1's `play()`), unless
      the player is already playing, or Play Type is Playback and no start time is picked yet (v3.49): Play then stays
      enabled for the time that the user picks. Disabled while a chain is running. TC-133.
    - `#camera_disconnect` stops a Playing/Paused stream and turns SUNAPI Off. Enabled while
      connected, connecting, or streaming.
    - `#connection_status` (`data-phase` = `idle`/`attention`/`connecting`/`connected`/`failed`) shows
      "Not connected", "Connecting to <protocol>://<host>:<port> …", "Connected · <Model> · FW
      <FirmwareVersion>" (target address until `deviceinfo` arrives), or a failure reason, plus
      `#stream_status` ("● Live", "● Playback", "Paused") while the selected player streams.
    - A failed chain names its reason in `#connection_status_text` and what to do in
      `#connection_hint`: a `checkUserAccount()` AuthError → see FR-4.12.5 (v2.93; was "Missing
      connection details"); SUNAPI
      code 401 → "Authentication failed (401)"; 490 → "Account locked (490)"; 408 → "Timed out
      (408)"; 0 (request never completed) → "Camera not reachable", with a certificate hint when the
      protocol is HTTPS (the "Bypass Untrusted Certificate" option only in the extension); anything
      else → "SUNAPI error <code>" + its message. The existing error popups are unchanged.
    - Any SUNAPI Off (switch, Disconnect, Discovery selection, cancelled chain) returns the status to
      "Not connected".
  - **FR-4.12.2 Device summary** (`#device_summary`, shown only while connected): Model, Name,
    Firmware, Serial, MAC (`system.cgi deviceinfo`), Address, Channels, Time zone, SUNAPI (CGI) and
    ONVIF versions, and capability badges for what the page already detects (SIP call, Fisheye,
    Motion detection, Temperature, Early fire detection). Camera-supplied text is set as text.
  - **FR-4.12.3 Control tabs** (`#control_tabs`, ARIA tablist; ←/→/Home/End move between tabs; the
    last tab is kept in `localStorage` `wisenet-control-tab`):
    - **Video** (default): Player List, Type, Channel, Profile; Video Control; Playback (manual and
      Calendar flows, Timeline); Video Source; Fisheye.
    - **Audio**: Audio Control, Volume, Talk, SIP Call, Audio shift.
    - **Tools**: Backup, Instant playback (incl. Seek), Screen.
    - **Advanced**: SUNAPI, GMT, Timezone, Language, Is Android?, Show Statistics, Reconnect,
      Renderer Type, Audio Transcode Type.
  - **FR-4.12.4 Discovery list** (FR-2):
    - Each table row ends with a Connect (▶) and an Open web page (🌐) button, drawn by CSS so the row's
      text is still the six cells. Connect selects the row (FR-2.5) if needed and runs FR-4.12.1's
      Connect, with the device's saved account if there is one (v3.35, [`saved-accounts`](../saved-accounts/SRS.md) FR-4); the web button opens the row's Http URL, or `<protocol>://<ip>:<port>/` when it has
      none, in a new tab, without changing the selection. Double-clicking a row connects too.
    - `#recent_devices`: up to 6 chips for devices connected to successfully, newest first, stored in
      `localStorage` `wisenet-recent-devices` as `{name, ip, port, protocol}` only — never the user
      name or password. Name is the device's Model (else its discovered name). Clicking a chip applies
      it like a row selection (FR-2.5, so FR-4.10's port lock still applies outside the extension)
      and connects.
    - `#discovery_collapse` ("Hide list"/"Show list") hides `#discovery_body` (search, table,
      topology); the recent-device chips stay visible.
  - **FR-4.12.5 Connection form layout** (v2.93). Requested directly by the user: the inputs sat
    crowded on the left of a wide card with too little spacing.
    - Each field's label sits above its input. Target row: Hostname / IP (takes the free width), Port
      (fixed, 88px), Protocol. Account row: User and Password, equal widths. All inputs and the
      Protocol switch are 34px tall. Labels drop their trailing colon ("Hostname / IP", "Port",
      "Protocol", "User", "Password").
    - Breakpoints follow the card's own width (container query, since the right panel is resizable):
      ≥ 960px the target and account rows sit side by side (3:2); ≤ 440px Protocol and Password wrap
      to their own lines.
    - Below the fields: the Bypass checkbox (extension only), then a footer row separated by a rule —
      `#connection_status` on the left, Disconnect then Connect (primary, last) on the right.
    - A `checkUserAccount()` AuthError (Connect with an empty field; nothing is sent) sets `data-phase`
      `attention` (amber dot, no red border) and one line naming the field — "Enter a user name to
      connect", "Enter the password to connect", "Enter a hostname or IP address to connect", "Enter a
      port number to connect" — with no hint line. That input gets `aria-invalid="true"` (amber
      border) until it is typed into or the status changes. The existing error popup is unchanged.
  - **FR-4.12.6 Camera certificate help** (v3.15, every page). Requested directly by the user: on the
    GitHub Pages demo an https:// camera never connected. The camera answers CORS for that origin; the
    browser drops the request first, because of a self-signed certificate (or one not issued for the
    IP, `net::ERR_CERT_COMMON_NAME_INVALID`), and, on a page served from the internet, until the user
    allows local network access for the site. No page code can override either.
    - `#camera_accept_certificate` ("Open camera to accept certificate") sits under
      `#connection_hint`. It is shown only after a failed chain that `describeConnectionFailure()`
      classifies as "Camera not reachable" for an https:// target (code 0 or a `TypeError`), and is
      hidden by every other status change. Clicking it opens `https://<host>[:<port>]/` (the
      Connection card's target; port 443 is left out) in a new tab (`noopener`).
    - The page cannot tell a rejected certificate from an unreachable host, so the hint keeps saying
      "if". Outside the extension the hint also says to allow local network access when the browser
      asks.
    - The ⚙️ Settings dashboard gets a "Camera certificate" section (`#settings_camera_certificate`) on
      every page: a "Camera address" field (`#settings_camera_certificate_address`), refilled from the
      Connection card each time the dashboard opens (host, plus the port only when the protocol is
      HTTPS and the port is not 443), and "Open camera to accept certificate"
      (`#settings_camera_certificate_open`, Enter in the field does the same). The address accepts
      `host`, `host:port`, `[v6]:port` or a pasted URL (its scheme and path are dropped); the button is
      disabled while the field holds no usable host. Nothing is stored.
    - The legacy error popup (FR-13) still opens on the same failure and must be closed before the
      button can be clicked.

- **FR-4.13** (v3.32, extension only): **An HTTP device logs in through the native host**, on Connect and in the tiles of FR-2.18.
  The browser answers a camera's `Digest` challenge with its own login window and holds the request; the player gave up after
  5 s with "Camera not reachable".
  - No answer through the host (not installed, an address it refuses, device out of reach): the browser's client is used, as before.
  - **A refused login (401, 490) is not tried again in the browser**: devices lock the account.
  - No answer within 5 s: the connection fails with 408, as in the browser.
  - The stream stays a browser WebSocket (`ws://`). HTTPS and web pages are unchanged.

## FR-5: Video Source / Profile List

- **FR-5.1**: `setChannelWidgetMode(useSelect)` swaps `#channel` between a plain `<input>` and a
  `<select>` in place, preserving its current value and re-binding the `change` listener.
  `setProfileWidgetMode(useSelect)` (v2.38, `src/shared-v2/`-only — see DESIGN.md's "Deviations from
  legacy behavior" v1.58) mirrors this exactly for `#profile`: swaps it between the original typed
  `<input>` and a `<select>` of the selected channel's profile Names, re-binding `change` to
  `onProfileFieldChange`/`changeprofile` as appropriate. Called from `renderVideoProfileInfo()` (below)
  with `useSelect = profiles.length > 0` for the selected channel, and with `false` from
  `on_change_use_sunapi_client()`'s SUNAPI-Off branch alongside its existing
  `setChannelWidgetMode(false)` call. Unlike `setChannelWidgetMode()`'s own input→select swap (whose
  captured pre-swap value is never re-applied — dead on that path, since a brand-new `<select>` starts
  with no options to match it against), `renderVideoProfileInfo()` captures `#profile`'s pre-swap value
  and re-applies it once the new `<option>`s exist, so a value already there (typed manually, or
  restored from `player.profile`/`.profile_number` by session.ts's `on_player_select()`) carries over
  instead of being silently discarded. A native `<select>` always has *some* option selected, so with
  no prior value to restore, `#profile` silently defaults to the channel's first profile (highlighting
  its row) without firing `change` — same precedent `#channel`'s own select already set.
- **FR-5.2**: `renderVideoProfileInfo()` is a pure render from `deviceInformation.channels` (no
  network call): populates `#video_source_summary` and one `.profile-row` per profile in
  `#video_profile_list`, each showing Default/Event/Record badges (compared against the channel's
  `ProfilePolicy.DefaultProfile`/`EventProfile`/`RecordProfile` — non-exclusive, a profile can carry
  multiple badges) and an encoding-summary line; the row matching `#profile`'s current value gets
  `.selected`. Full badge-meaning spec: [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §4.
  Also rebuilds `#profile`'s own `<option>`s when it's in `<select>` mode (FR-5.1), so the row list and
  the compact `#profile` field always reflect the same profile set.
- **FR-5.3**: Picking a profile — via `#profile`'s own `<select>` (FR-5.1, v2.38) or by clicking a
  profile row — applies to the player through one shared `applyProfileSelection()` helper: it calls
  `changeprofile()` (FR-4.4), which — per FR-4.11 (v2.76) — stops a Playing/Paused stream; the new
  profile takes effect on the next explicit Play (the earlier immediate Live restart here was removed
  by explicit user decision). Not applicable to Playback, where `#video_source_group` is already hidden
  (v1.34). Clicking a profile row still sets `#profile`'s value via direct `.value =` assignment
  first (works whether `#profile` is currently an `<input>` or `<select>`) — since that never fires
  the native `change` event, the row-click handler calls `applyProfileSelection()` directly instead of
  depending on one. `#profile`'s own `<select>` mode doesn't have this gap (a real user selection
  always fires a genuine `change`, wired to `onProfileFieldChange()`, which calls
  `applyProfileSelection()` then re-renders the row list to keep its `.selected` highlight in sync).
  This is a fixed deviation from `src/shared/`'s own gap, documented in
  [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §4 (that doc still
  describes `src/shared/`'s untouched original, where `#profile` also never becomes a `<select>`) —
  see `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" (v1.57/v1.58).
- **FR-5.6** (v3.44): **No camera can stop the page.** No request to a camera is a synchronous one. The player sends `getclientip` that way as
  soon as it gets its `sunapiClient`, so every player gets it through `attachSunapiClient()` (`modules/playerSunapiClient.ts`), which makes
  all requests asynchronous. The next requests to that camera wait for the answer of `getclientip`.
- **FR-5.4** (v3.30, withdrawn in v3.33): the dialog with several channels. FR-5.5 took its place and its button.
- **FR-5.5** (v3.33): **Channel grid.** Several channels of the connected camera at once in `#video-panel`, Live only
  (`modules/channelGrid.ts`). `#multi_channels` (beside Channel) shows while a camera with more than one channel is connected and
  Play Type is Live; it opens and closes the grid.
  - **Opening**: by the button. The choice is remembered (localStorage `wisenet-channel-grid`): when the grid was open the last time,
    **Connect** opens it instead of playing one channel. Not during a camera tour (FR-2.17).
  - Number of channels: `attributes.cgi`'s `System/Limit/MaxChannel`, also when the answer is kept as XML text; without it the
    number of video sources. At most 64. Device Type Camera only: an NVR's Live URL has no profile, so four channels would be four
    full streams (ROADMAP F16).
  - **One, four or nine on a page** (v3.57), chosen with `#channel_grid_layout` in the bar below the video: 1×1, 2×2 (at first) and 3×3. The
    choice is remembered (localStorage `wisenet-channel-grid-layout`). 3×3 is offered only for more than four channels and in a window
    wider than 600px; without it, 2×2 shows and the choice is kept. v3.64: also 1×2 (side by side) and 2×1 (one above the other). A page with fewer channels uses fewer columns.
  - A change of the layout shows the page that has the selected channel, which stays selected. Channels that stay on the page play on; only
    the streams of the others start or stop. **1×1** plays the large picture, as Enlarge does, and has no Enlarge: the streams of the other
    channels are closed, whereas Enlarge keeps them for a quick return.
  - **One large channel with small ones beside it** (v3.64): 1+3, for three channels or more, and 1+5, for more than four; neither in a window up to 600px wide. The selected channel has the
    large place and plays the large picture; selecting another one gives the place to that, and only these two streams start again, with the sound kept.
  - It starts with the page of the current channel. `#channel_grid_previous` / `#channel_grid_next` close the streams of one page and open
    those of the other.
  - Each channel has its own player (`rtsp-over-websocket2` to `10`; a channel that stays on the page keeps its own) and plays the small profile of
    FR-2.18. The page's own player (`rtsp-over-websocket1`) stops and is hidden.
  - **One channel is selected**, marked with a border: by a click, by `#channel` or by `#player_list`. It is the page's selected
    player, so every control is about it: profile, Capture, audio, Talk, the right-click menu, time readout, status, ONVIF popups and
    log panels. Selecting does not reconnect. The other players do not change the controls.
  - **Play, Stop, Pause and Resume** are for the selected channel, or with `#channel_grid_scope` on "All shown" for every channel on
    the page. With "All shown" a button is enabled when at least one channel can use it. It starts with "Selected channel" each time.
  - **Enlarge**: a double-click (also `#channel_grid_enlarge`) lets the channel fill the panel, with the profile that the user had
    chosen for the page's own player, or the largest picture when the channel does not have that profile. Its stream starts again
    when the profile differs; the others go on, hidden. A double-click, the button or **Esc** brings the grid back. Selecting
    another channel meanwhile enlarges that one. The player's own double-click (fullscreen) does not apply in the grid.
  - **Sound**: only the selected channel. When a channel with sound loses the selection, the newly selected one gets it.
  - The channels log in one after another. **After a refused SUNAPI login no other channel tries**, and Play stays disabled; a
    refused stream (the user may not see that channel) concerns that channel only. No picture for 20 s: "No video received" with
    **Try again**; the channel still shows when a picture comes later.
  - **Closing** with the button, or a change to Playback: the page's own player takes over the selected channel, and with the button it
    plays when that channel was playing. A changed address, user, password, port, protocol or Device Type, another device, SUNAPI Off
    and Disconnect also close it; the page's own player then keeps its own channel.
  - Not in the grid: Dewarp (FR-6.14).

## FR-6: Video Control

- **FR-6.1**: `#play_button`/`#stop_button`/`#pause_button`/`#resume_button` call the player's
  `.play()`/`.stop()`/`.pause()`/`.resume()`; `play()` only calls through when player `.device ===
  'camera'`.
  - **NVR** (v3.69): Live plays, with the player's own NVR address. Not checked with a real recorder.
  - **TODO (Milestone: NVR playback)**: recordings of an NVR do not play; the page says so. It needs a real NVR account to design and check against.
- **FR-6.2**: `#capture_button` sets player `.filename` (from `#backup_filename`, or an ISO-timestamp
  fallback) then `.capture(filename)`; `#capture2_button` nulls `.filename` then calls `.capture()`
  with no argument (in-memory capture). The player's `capture` event populates `#capture`'s `<img>`
  via `URL.createObjectURL` and opens the capture modal (FR-13).
- **FR-6.3**: The Live/Playback switch (`play_type_toggle`) shows/hides `#playback_control`, sets
  player `.playType`, and resets player `.overlappedId = 0` when switching to Playback.
  **`src/shared-v2/` (v3.02):** switching to Playback while a Live stream is still running (Connect
  starts one) stops it first, the reverse of Go Live; `.playType`/`.overlappedId` change only after
  its STOPPED (or the 5 s fallback), and not at all if the switch was undone meanwhile. Before this
  the Live stream kept playing under the Playback UI, the player stayed `PLAYING`, and timeline picks
  and Play did not apply.
- **FR-6.4**: `#framedrop` and `#iframe` share one handler, writing player `.framedrop` — a second,
  `#iframe`-specific function exists in source but is never wired to anything (dead, see § Known
  dead controls). **`src/shared-v2/` (v2.92):** `#iframe` has its own handler, `onchangeiframe()`,
  which sets the player's `iframe` (the RTSP URL's `iframe` parameter). A running session is stopped
  and played again so it applies (Playback resumes from its last position via FR-6.9's STOPPED
  handling). The checkbox starts from the player's value, not the markup's `checked` attribute. Needs
  rtsp-over-websocket with REQ-PLY-148 (before it, `iframe = false` turned it on).
- **FR-6.5**: `#reconnect` has no listener of its own; it is only *read* inside the player's
  `statechange` handler's `STOPPED` branch — if checked, playback restarts immediately.
- **FR-6.6**: `#minimap` writes player `.minimap`; starts disabled, enabled only while playing.
- **FR-6.7**: `#bestshot` writes player `.bestshot`.
- **FR-6.8**: `#renderer_type` writes player `.type` ("null"/"video"/"canvas"), defaulted to
  `'video'` at setup to match the HTML's pre-selected option.
- **FR-6.9**: The player's `statechange` event is the master button-state machine: `PLAYING` enables
  Stop/Pause/capture, disables Play/Resume, conditionally enables Unmute/Forward/Backward/Speed;
  `STOPPED` removes any injected live-clock fields, resets all button states, disables audio
  controls, honors `#reconnect` (FR-6.5), and clears the player's own `startTime`/`endTime` back to
  `null` (v1.26, `src/shared-v2/` only) so a later plain Play doesn't silently reuse a stale prior
  playback range; `PAUSED` swaps Pause↔Resume; `STEP` enables Resume/capture. **v1.27**: the
  `startTime`/`endTime` reset now only runs when the stopped player's own `playType` is
  `PLAYBACK` (Live never sets these fields, so there is nothing to reset), and is wrapped in its own
  `try`/`catch` — matching this same branch's documented `#timestamp_date`/`#timestamp_time`
  `.remove()` guard above, since a real regression hit the exact same failure class: clicking Stop
  during Playback sent a real RTSP `TEARDOWN` and got a real response, but the `<video>` element
  never actually stopped (kept looping its last ~2s of buffered MSE data) — `player.startTime =
  null` threw (`@melchi45/rtsp-over-websocket`'s `startTime` setter never accepted `null`, unlike
  `endTime`'s, fixed there too — see that package's `MEMORY.md`), and since that throw happened
  synchronously inside a `dispatchEvent` chain invoked from deep within the RTSP client's own
  connection callback, it unwound all the way back up and aborted the callback *before* it ever
  fired the one responsible for tearing down the local video/MSE state. Found live via a console
  trace the user asked to have added across that whole chain. Reported directly by the user.
  **v1.28**: `startTime` is no longer unconditionally nulled — read (before the `#timestamp_date`/
  `#timestamp_time` elements are removed a few lines above) from those fields' own last value (the
  last actually-played position, kept live by `updateTimestampReadout()`) and, when present, used to
  build `startTime` (`${date}T${time}Z`) instead of `null`, so a later plain Play resumes from where
  Stop was clicked rather than requiring a fresh Selected Time/timeline pick. Falls back to `null`
  when no timestamp was ever received this session (e.g. stopped immediately after Play, before the
  first `timestamp` event). `endTime` is still always cleared — resuming plays forward indefinitely
  from the stop point rather than staying bound to whatever range was originally searched for.
  Requested directly by the user.
- **FR-6.9 v3.02 (`src/shared-v2/`)**: the STOPPED branch's `startTime` rewind (v1.28) now uses the
  play type the session *started* with (captured at its first `PLAYING`), not the element's current
  one -- stopping a Live stream after the switch to Playback used to write the Live position into
  `startTime`. It also skips the rewind, keeping `startTime`/`endTime`, when the user picked a
  Selected Time since the session started (a pick made during playback, or while the stop was in
  flight). (v3.02 also re-assigned `startTime` in `play()` to work around rtsp-over-websocket issue #7,
  late frames refilling the player's resume position after `stop()`; **v3.04** removes it, fixed in
  1.1.20 by REQ-PLY-150.)
- **FR-6.10**: The player's `error`/`close`/`meta`/`resize`/`waiting`/`statistics` events: `error`
  appends to `#debug` directly (own `_useDebug` gate, independent of `changedebug()`); `resize`
  additionally applies the reported width/height to the named element; the rest are debug-log-only
  or no-ops (`statistics`'s body is fully commented out). **v2.31**: `waiting` is no longer purely a
  no-op — when its detail reports `media === 'video' && playerClosed === true` (a new field
  `@melchi45/rtsp-over-websocket` added to the `'waiting'` event, signaling that this particular
  RTP-packet-loss notice also tore down the player's internal decoder — see FR-6.11 v2.31 below),
  `onWaiting()` (`videoControl.ts`) additionally disables `#forward`/`#backward` for that window.
  **v2.33**: this `onWaiting()`-based disable was removed again (not a revert of v2.31 — a
  simplification) — `playerClosed` and the new `'playerstatechange'` event (FR-6.11 v2.33 below)
  are both sourced from the exact same `MediaRouter.player` setter call, so the new event already
  covers this case, and does so more correctly (it also keeps the buttons disabled through any
  later PAUSED/PLAYING/STEP statechange that arrives before the player actually comes back, which
  this narrower special-case didn't).
  **v2.39 (feature, requested directly by the user)**: `error` events reporting an RTSP 503
  (`@melchi45/rtsp-over-websocket`'s `RtspClient.ts` reports this as `errorCode` `0x0201`/513
  decimal — typically the device refusing the connection because every Overlapped Playback ID slot
  is already in use) now also surface via `popup()` (`modals.ts`'s `#myModal`), the same modal every
  other player-reported error already uses (`play()`'s `AuthError`/`RTSPOverWebSocketBaseError`
  catch, FR-6.x), with the same `Error Code: <hex>` / `Error: <message>` markup — previously this
  only ever reached the Debug Information panel, which is collapsed by default and easy to miss, so
  a real connection failure could go unnoticed. Other `error` events are unaffected (still
  debug-log-only).
- **FR-6.11 (v2.25, real behavior — no longer a "Known dead control")**: `#forward`/`#backward`
  call the player's `.forward()`/`.backward()` — real frame-level stepping already implemented in
  `@melchi45/rtsp-over-websocket` (`RTSPOverWebSocket.ts`, backed by the canvas renderer's
  `StepBufferList`), just never wired to these buttons in either `src/shared/` or `src/shared-v2/`.
  Both methods only require the player's `playType` to be `PLAYBACK` (checked internally, throws
  otherwise) — not a particular `readyState` — so stepping works independent of Pause/Resume, per
  the user's explicit request. Each step's resulting `timestamp` event flows through the existing
  `ontimestamp()`/`updateTimestampReadout()` pipeline (FR-7.7) exactly like ordinary playback does,
  keeping `#timestamp_date`/`#timestamp_time` current at the stepped-to position — which is what
  FR-6.9's v1.28 resume-from-stop-point logic already reads on the next Stop → Play, so no
  additional plumbing was needed for "Play resumes from where Forward/Backward left off."
  Frame-accurate stepping itself only works with `#renderer_type` set to `"canvas"` —
  `VideoTagPlayer.forward()`/`backward()` (the `"video"` renderer, the default) are no-ops in the
  library, a pre-existing constraint of `@melchi45/rtsp-over-websocket`, not something this app
  controls. **v2.31 (fixed, found live)**: clicking `#forward`/`#backward` while
  `MediaRouter.player` (an internal, lower-level object than the `RTSPOverWebSocket` element itself)
  was momentarily `null` — torn down independently by `onWaiting()`'s covert-mode/packet-loss
  teardown — used to throw `Cannot read properties of null (reading 'forward')` inside
  `@melchi45/rtsp-over-websocket`, caught by `videoControl.ts`'s own `try`/`catch` (so the page never
  crashed, but the step silently failed). Root-caused and fixed in that package (`player !== null`
  guard, replacing a non-null assertion — see its own `MEMORY.md`); this repo's complementary fix is
  FR-6.10 v2.31 above, which proactively disables the buttons for the teardown window instead of
  relying solely on the library-side guard's silent no-op.
  **v2.32 (fixed, found live)**: `forward()`/`backward()` (`videoControl.ts`) now disable both
  `#forward`/`#backward` immediately after a successful call, only re-enabled by the next
  `'statechange'` STEP event (this step actually completed) or PLAYING event (covers the v2.31
  stalled-step path) — a console trace showed a focused button's held-key auto-repeat (or rapid
  re-clicking) firing dozens of overlapping `forward()` calls per second, and `MediaRouter.ts`'s
  step state (`stepFlag`/`stepCmd`/`stepStatus`) is one shared machine, not per-direction, so an
  overlapping click doesn't queue — it can stomp which direction the in-flight step resolves as.
  The disable is placed after the call succeeds, not before/on-error, so a click rejected for
  wrong `playType` (still throws, per above) never leaves the buttons stuck disabled with no event
  left to re-enable them.
  **v2.33 (fixed, found live)**: v2.31/v2.32 still left a real race — a step's own auto-pause ack
  (PAUSED `'statechange'`) can arrive and re-enable `#forward`/`#backward` (needed for the
  legitimate "manually paused, now want to step" case) *while* a separate, still-in-flight
  buffer-refill re-seek (triggered by an *earlier* step exhausting its local frame buffer — see
  `@melchi45/rtsp-over-websocket`'s corrected `onRTSPOverWebSocketStep` doc entry, which previously
  undersold this to "first click only") has `MediaRouter.player` still `null`; there is no ordering
  guarantee between that unrelated ack and the re-seek's own completion, so gating solely on
  `'statechange'` readyState can never close this. `@melchi45/rtsp-over-websocket` now exposes a
  dedicated `'playerstatechange'` event (`{ available: boolean }`) sourced directly from
  `MediaRouter.ts`'s `player` getter/setter — the one signal that's ground truth for "does a live
  decoder exist right now," independent of readyState. `videoControl.ts` tracks this as a module
  flag, `playerAvailable`, and every place that would enable the step buttons (`onstatechange()`'s
  PLAYING/PAUSED/STEP cases) now goes through a shared `updateStepButtonsEnabled(playType)` that
  checks it, instead of setting `.disabled = false` directly — so none of them can re-enable while
  the flag says the player is momentarily gone. As a side effect, this also fixed a narrower
  pre-existing gap: those same three cases previously only ever *set* `#forward`/`#backward`
  inside their own `playType === PLAYBACK` check and never *cleared* it otherwise, so switching to
  `LIVE` mid-PLAYBACK-session could leave them stale-enabled until some other case happened to
  reset them; `updateStepButtonsEnabled()` now unconditionally disables them for any non-`PLAYBACK`
  `playType` too.
  **v2.34 (fixed, found live)**: reported directly by the user as a follow-up to v2.33 — the
  buttons could still end up stuck `disabled` even after video had visibly resumed, if the
  `'playerstatechange'`/`'statechange'` events driving `playerAvailable`/`updateStepButtonsEnabled()`
  happened to be processed in an order that left `playerAvailable` at `false` past the point the
  player was actually usable again. `ontimestamp()` (FR-7.7, `playback.ts`) now calls a new
  `onPlayerFrameRendered(playType)` on every rendered `'playback'`-mode frame, forcing
  `playerAvailable` back to `true` and re-running `updateStepButtonsEnabled()` — a frame being
  rendered at all is direct, unambiguous proof a live player exists, so this is a safe
  self-correcting fallback layered on top of v2.33's event-driven mechanism, not a replacement for
  the prompt disabling `onPlayerStateChange()` still does.

- **FR-6.12 (v2.46, `src/shared-v2/` only)**: `#audio_encoder_mode` writes player
  `.audioEncoderMode` (`'auto'`/`'wasm'`/`'webcodecs'`), defaulted to `'auto'` at setup to match
  the HTML's pre-selected option — same pattern as FR-6.8's `#renderer_type`. Unlike FR-6.8, the
  underlying `@melchi45/rtsp-over-websocket` property forwards a change to an already-running
  session immediately (that package's own live-refresh design, mirroring its `debug` property),
  so no extra "only take effect on the next connect" handling is needed here. `src/shared/` has no
  equivalent control.
- **FR-6.13 (v2.74, `src/shared-v2/` only — no longer a "Known dead control")**: `#bestshotfileter`
  and its `#use_bestshotfilter` gate are wired to the player's bestshot filter, previously inert in
  both trees (the select stayed `disabled` forever, no listener on either — see § Known dead
  controls, from which they are now removed). Same class of fix as FR-6.11's `#forward`/`#backward`:
  a real capability that already existed in `@melchi45/rtsp-over-websocket` all along, just never
  called from either UI. `<rtsp-over-websocket>` lists `bestshotfilter` in `observedAttributes`;
  `attributeChangedCallback` forwards it to the player's `setBestshotFilter()` (and dispatches
  `changebestshotfilter`), which lower-cases and matches the string forms
  `person`/`face`/`facerecognition`/`vehicle`/`licenseplate` — exactly the `#bestshotfileter`
  `<option>` values. `setbestshotfilter()` (`videoControl.ts`) sets it via the **attribute**
  (`player.setAttribute('bestshotfilter', value)`), not the public `bestshotfilter` property setter:
  that setter takes a numeric enum index (0..4) and the `RTSPOverWebSocketBestshotFilter` enum isn't
  exposed as a global to this tree, whereas the attribute path accepts the select's own string value
  directly and the setter forwards to a running session immediately (same live-update shape as
  FR-6.12). `onchangeusebestshotfilter()` gates it: checked enables the select and applies its
  current value; unchecked disables the select and `removeAttribute('bestshotfilter')` →
  `setBestshotFilter(null)` → no filter, so the player isn't left filtering by a selection the user
  turned off. Starts unchecked/disabled at setup (filter off by default). `src/shared/` leaves both
  dead, same asymmetry as `#forward`/`#backward`/`#talk`. See `docs/window-ui/DESIGN.md`'s FR-6.13
  entry.
- **FR-6.14 (v2.80, `src/shared-v2/` only): Fisheye dewarp.**
  0. **Fisheye models only.** On every successful SUNAPI init, `attributes.cgi`'s
     `Image/Support/FisheyeLens` (XML `<attribute name="FisheyeLens" value="True">` in the `Image`
     group, or JSON `FisheyeLens`) decides whether the camera is treated as a fisheye at all. For every
     other camera no extra request is made, `#fisheye_control` stays hidden and the player's `fisheye`
     stays `null`, so its context menu shows **no** Dewarp group.
  1. **Lens lookup.** For a fisheye model, `system.cgi?msubmenu=deviceinfo` (`Model`) and then
     `image.cgi?msubmenu=fisheyelens&action=view` (`LensModel`, `CameraPosition`) are read, in that
     order (not concurrently with `attributes.cgi` — see FR-7.8.1's digest-auth race). SUNAPI exposes no
     FOV or projection, and `LensModel` (e.g. `AL1`) is an undocumented code, so the FOV/projection come
     from `fisheyeLens.ts`'s `FISHEYE_LENS_PROFILES` keyed by `Model`. Only entries whose FOV **and**
     projection were confirmed from a datasheet/product page go there (today: `XNF-A8014R` → 185°
     stereographic). Any other model uses the player package's default lens (equidistant 170°) and is
     shown as **unverified**. `CameraPosition` `Wall` → wall, `Ground` → ground, anything else →
     ceiling (only `Ceiling` has been seen on a real device). `#fisheye_lens_info` shows e.g.
     `XNF-A8014R · 185° stereographic · ceiling (LensModel AL1)` and `#fisheye_status` the hint
     `Right-click the video → Dewarp`.
  2. **Dewarp menu (player package).** The page sets the selected player's
     `fisheye = { fov, projection, mount }`. The player's right-click menu then shows a **Dewarp** group
     with one row per layout — Original / Dewarp / Panorama / Double Panorama / Quad / Rotate / Hemisphere / 1O + 3R / 1O + 8R / 4R — the active one check-marked; picking one sets the
     player's `fisheyeDewarpMode`. The player draws the layout itself in a WebGL overlay
     (`<canvas class="fisheye-dewarp-view">` inside its wrapper, z-index 1: above the video, below its
     statistics panel and menu) from its own decoded-video surface, following `<video>`/`<canvas>` swaps.
     Drag = pan/tilt a view (and select it), shift a panorama, orbit the hemisphere, or aim the selected
     view on the original circle; wheel = zoom; double-click = reset the layout. The selected view of
     Quad/1O+3R/1O+8R/4R is framed and its field of view outlined on the original. "Original" removes the
     overlay. All of this is the package's behavior (`@melchi45/rtsp-over-websocket` `FisheyeDewarpView`,
     `fisheyeDewarp.ts`); the page owns only the lens.
  3. **Image circle check.** The first time a layout other than Original is picked
     (`changefisheyedewarp`), the circle is measured on the first decodable frame (least-squares fit of the
     bright/dark rim on a ≤256px copy). If the frame is not square, the centre is off by >2% or the radius
     differs from half the frame by >5% — the lens assumption (centred circle inscribed in the short
     side) — `#fisheye_status` shows the reason (warning only; dewarp keeps running). A frame where no
     circle is found (e.g. an unreadable WebGL canvas) is logged, not warned about.
  4. **Old player bundle.** If the player element has no `fisheye`/`fisheyeDewarpMode` (a bundle
     without the Dewarp menu), `#fisheye_status` says so and nothing else happens.
  5. **Reset.** SUNAPI Off, any reconnect (`initSunapiManager()`) and an init failure set the player's
     `fisheye` back to `null` (which also turns dewarp off and hides the menu group) and hide the control
     (same call sites as FR-8.7's `resetSipCall()`).
- **FR-6.15 (v2.90, `src/shared-v2/` only): Stream-stall loader.**
  1. **Never while stopped.** The player package's own loader (`element.loading`, which appends a
     `div#loader.loader` on every `waiting` event and skips removing it once the player is STOPPED) is
     turned off (FR-14.2). Any `div#loader.loader` still found as a direct child of a player is removed
     on every state change away from PLAYING.
  2. **Shown only while playing and stalled.** The page overlay (`.stream-loader`, `role="status"`) is
     shown for a player only while its last `statechange` was PLAYING **and** either (a) no video
     progress has been seen for 2.5 s, or (b) the player's last `waiting` event (video) was `true`.
     Video progress = a `timestamp` event, a `statistics` event with video `fps > 0`, or a change in the
     inner `<video>`'s `totalVideoFrames`/`currentTime` (sampled every 500 ms while playing). The 2.5 s
     grace period restarts on every transition to PLAYING, so a normal start never flashes it.
  3. **Connection hint.** The overlay reads "Waiting for video…" and "No video for N s"; if an `rtsp`
     event (e.g. a GET_PARAMETER keep-alive response) arrived within the last 70 s it adds
     "· connection alive", telling a live-but-silent session apart from one still being judged.
  4. **Hidden immediately** on PAUSED/STOPPED/STEP, `close`, or the first video progress.
  5. **`#use_waiting_icon`** (checked by default) turns the overlay on/off; off hides it at once.
  6. The overlay is `pointer-events: none` (the player's own menu/controls stay usable) and honours
     `prefers-reduced-motion`.

- **FR-6.16** (`src/shared-v2/`-only, v3.19): **Keyboard shortcuts.** Space = Pause, Resume or Play,
  whichever button is enabled (in that order); ← / → = step back/forward one frame, in Playback only;
  F = fullscreen. A key clicks the page's own button, so it is subject to the same enabled state.
  Ignored with a modifier key, in a text field, select, tab or slider, and while a dialog is open;
  Space is also left to a focused button or link. F goes by key position, so it works in a Korean
  input mode. The buttons' tooltips and `aria-keyshortcuts` name the keys.
- **FR-6.17** (v3.86): **Pixel density** (`#density_control` in the Tools tab): how many pixels a meter has where people or vehicles will be, and what that is enough for.
  - The user enters a length (or takes a door of 0.9 m, a person of 1.7 m, a car of 1.8 m wide), presses **Measure** and clicks both ends of it on the playing video, as for a line of the video analysis. Esc cancels; stopping the video clears it.
  - Shown are pixels per meter, millimeters per pixel, the size of the picture it was measured in, and for the seven levels of IEC 62676-4:2025 (20, 40, 80, 125, 250, 500 and 1500 pixels per meter) whether it is enough. Number plates are in *Validate*.
  - Less than 15 pixels are not measured, as each click can be a pixel or two off. Lens distortion is not corrected: a hint says to measure near the middle, and that it holds at this distance and for this profile only. Not for fisheye cameras.

## FR-7: Playback

- **FR-7.1 (v2.0, `src/shared-v2/` only)**: search is driven entirely by the shared Event Timeline
  widget's own 1H/6H/1D/1W/1M/1Y preset buttons (`docs/event-timeline-component/SRS.md` FR-5),
  anchored to real wall-clock **now** — there is no typed date-range input in this panel any more.
  `updateManualPlaybackPanelVisibility(isVisible)` (`playback.ts`), called from
  `updatePlaybackSunapiUIVisibility()` (`playbackCalendar.ts`, FR-7.8) whenever `#playback_control`'s
  own visibility is decided, fires a default "1 day ending now" search (`runManualTimelineSearch()`)
  the first time this panel becomes visible each time Playback mode is (re-)entered (mirroring
  FR-7.8.3's Calendar auto-firing its first month search) — self-initializing a SUNAPI session if
  needed, exactly as the retired `search_overlapped_id()` used to. **As of v2.51 (FR-7.8)**, this
  panel — like `#playback_control_calendar` — is never shown at all unless SUNAPI is already On, so
  in practice this self-init path is now unreachable via `#playback_control`'s own visibility
  trigger (it would only still matter if some other future caller made this panel visible without
  SUNAPI already On); see FR-7.8's v2.51 entry for why (a real bug: SUNAPI Off silently
  reconnecting). **As of FR-15
  (`docs/event-timeline-component/SRS.md` v2.11)**, the resulting Overlapped Id select renders
  inside the shared Event Timeline widget's own toolbar (`#overlapped_id`, immediately left of the
  1H/6H/1D/1W/1M/1Y buttons), not a standalone `#overlapped_id_area` any more. A preset click
  re-fires the same sequence for `[now - preset, now]` instead. DEVIATION from legacy behavior
  (`#search_overlapped_id`/`#search_date`/`#start_date`/`#end_date`/`#support_end_time`/the 1 Day-3
  Month toggle/`#search_timeline` are all retired) — reported directly by the user: "start_time isn't
  a search feature ... search should default to 1 day, using the timeline's own preset buttons."
  `src/shared/`'s own original manual flow is untouched and keeps its legacy behavior.
- **FR-7.2**: retired (v2.0) — `search_date()`'s own recorded-day-range-clamping feature had no
  remaining date-range input to clamp once FR-7.1 above removed `#start_date`/`#end_date`.
  `parseRecordedDaysFromCalendarSearch()` (the shared per-day-bitmask parser it introduced) is kept,
  still used by FR-7.8.4's Calendar month search.
- **FR-7.3**: getOverlappedIdList()/getTimeline() are now issued by `runManualTimelineSearch()`
  (FR-7.1 above) instead of the retired `search_oneday_timeline()`/`search_three_month_timeline()`/
  shared `runTimelineSearch()` dispatch — sequenced (Overlapped Id, then Timeline), same digest-auth-
  race rationale as FR-7.8.5's Calendar equivalent (see `MEMORY.md`). **`getTimeline()` resolves with
  `{TimeLineSearchResults: [{Channel, Results: [...]}]}` — the array `updateTimeline()` needs is
  `timeline.TimeLineSearchResults`, not the resolved value itself** (the vendored SDK's
  `getTimeline()` has no `extract` option, so it returns the device's response envelope as-is). If
  `timeline` itself is falsy, throw `timeline.Error.Details` (matches the original; not defensively
  guarded). `#timeline`'s `display` is set to `"block"` on success, not `"inline"` (its own static
  HTML default, easy to mistake for what code should set it back to).
- **FR-7.4 (v2.0)**: Manual Start/End Time moved into the shared Event Timeline widget as "Selected
  Time" (`docs/event-timeline-component/SRS.md` FR-13) — see FR-7.6 below for the full behavior.
  `#start_date`/`#start_time`/`#end_date`/`#end_time`/`#support_end_time`/`#manual_end_time_group`
  no longer exist in `src/shared-v2/`; `docs/architecture.md`'s "Playback controls" section documents
  the legacy (pre-v2.0) design these replaced, still accurate for `src/shared/`'s own untouched
  original.
- **FR-7.5**: `#speed` writes player `.playSpeed`; starts disabled until playback begins. **v2.23**:
  the reverse direction also exists now — the player's own `changespeed` event (dispatched by
  `RTSPOverWebSocket.ts` when a device rejects/clamps a requested RTSP `Scale` and reports back the
  one it actually applied instead) updates `#speed`'s displayed value to match
  (`onchangespeed()`, `playback.ts`, wired in `playerEvents.ts`). Without this, `#speed` kept
  showing the requested speed even when the device was actually playing at a different one — reported
  directly by the user with a real RTSP transcript (`Scale: 0.75` requested, `Scale: 1` echoed back
  in the `200 OK`). A corrected value with no matching `<option>` is a normal native `<select>`
  no-op. **v2.27**: `<option value="1">1x</option>` now carries `selected` — with no `<option>`
  marked `selected`, a native `<select>` defaults to whichever is first in DOM order, which for
  `#speed` is `0.25x`, not `1x`. That default silently disagreed with
  `RTSPOverWebSocket.ts`'s own internal `_playSpeed` default (`speed_1x`, value `1`), so on a fresh
  page load or a brand-new playback open, the device's `Scale: 1` response matched `_playSpeed`
  exactly — no mismatch for v2.23's self-correction to detect — and `#speed` was left showing
  `0.25x` indefinitely even though playback was actually running at `1x`. Reported directly by the
  user with a real RTSP transcript (`Scale: 1.000000` requested and echoed back) after the v2.23
  self-correction path was traced end-to-end and found to be working correctly, isolating the bug
  to this HTML default instead. `src/shared/window.html`'s equivalent `#speed` markup has the
  identical missing-`selected` issue, left as-is since that tree is untouched by this reimplementation.
- **FR-7.5 v2.95 — direction + magnitude.** The single 26-option `#speed` list ("0.25x".."256x", then
  "-0.25x".."-256x") is split: `#speed` holds the magnitude only (0.25x–256x, `1x` selected) and
  `#speed_direction` (`aria-pressed="true"` = reverse, accent-coloured) the sign, so reverse is one
  click and either half can change without re-picking the other. `getRequestedSpeed()` sends the same
  strings as before (`"2"`, `"-2"`). `setSpeedControls()` shows a signed value in both controls; it is
  used by `onchangespeed()` (v2.23's device correction) and by the drag-seek reset to `1`.
  `#speed_direction` mirrors `#speed`'s `disabled` through a `MutationObserver`, since `#speed` is
  enabled/disabled in several places (`videoControl.ts`, `backup.ts`). The `+0.0x`/`-0.0x` options
  are gone: `Number('-0.0') === 0`, so the player resolved both to the same 0x entry, which plays
  nothing (Pause does that).
- **FR-7.6 v2.96 — update in place.** When the current `state.eventTimeline` is one `updateTimeline()`
  itself mounted (tracked in `timelineMount`) with the same `onRangePresetSelect`/`onRuleTypeChange`,
  the new rows/items/range/Overlapped Ids go through `setData()` (event-timeline FR-18) and the Rule
  options through `setRuleTypes()`; nothing is destroyed. Otherwise — first search, the Calendar
  flow's callback-less shell (FR-16), or a switch between the manual and Calendar flows — it destroys
  and mounts as before. Selected Time is restored from `lastSelectedTime` either way. The playhead is
  moved to the first item only for a new range: for the same range (a Rule change) FR-9's auto-paging
  would otherwise move the zoom window FR-18 just kept.
- **FR-7.6**: `updateTimeline(results)` builds and mounts a custom event-timeline widget
  (`src/component/event-timeline/`'s `mountEventTimeline()`) — **not** `vis.Timeline` as of v1.16;
  see [`docs/event-timeline-component/`](../event-timeline-component/) (MRD/PRD/SRS/DESIGN/TC) for
  the widget's own full spec, this is only a pointer. `updateTimeline()` still builds the same
  `"All"` (every Normal + Rule# event on one row) + one-row-per-distinct-Rule# data shape as v1.15
  did (`assignEventColorClass()`'s Rule#-keyed coloring, unique second `id` for each Rule#'s
  duplicated row copy — unchanged), just reshaped into the new component's `rows`/`items` options
  instead of a `vis.DataSet`/groups pair. **v2.10**: `"Normal"` additionally gets its own detail row
  too (only when at least one Normal-classed item is present, same as any Rule# row), instead of
  only ever appearing merged into `"All"` — requested directly by the user. **v2.11**:
  `updateTimeline()` used to skip mounting anything at all (just a "Result is empty" popup) whenever
  a search's `Results[]` came back empty — relaxed to only treat the *outer envelope* being empty
  (`results.length === 0`) as that error case; a valid response with zero matching events for the
  requested period (an ordinary outcome for a short preset like 1H) now still mounts an empty
  timeline, with `updateTimeline()`'s own requested `[fromDate, toDate]`/`[strSearchStartTime,
  strSearchEndTime]` threaded through as the widget's new `dataRange` (`docs/event-timeline-component/SRS.md`
  FR-2 v2.7) so the full requested period is what's actually shown, not a collapsed
  wherever-the-data-happens-to-be range. Requested directly by the user. As of v1.17, each item's/
  row's *displayed* `label` (not
  its `id`/`rowId`, which stay the raw `Type` string for grouping/coloring) resolves a `"Rule<N>"`
  `Type` to that rule's configured `RuleName` via `resolveEventLabel()`, looked up in
  `state.dynamicRuleEntries` (the same `getDynamicRules()` entries FR-7.8.2's Rule dropdown uses,
  cached there by `refreshEventRules()`) with the same `Type=Rule<N>` = entry's 0-based `Rule` + 1
  offset documented under FR-7.8.2 — falling back to the raw `Type` string if no matching/named
  rule is cached (e.g. the calendar panel hasn't fetched rules yet this session). v1.19 through
  v2.12 additionally required the candidate entry's `EventSources` to include the currently
  selected player's own channel, and v1.25/v2.12 filtered `Results[]` itself the same way before it
  ever reached `updateTimeline()`'s rows/items — both reverted as of **v2.35**: a real device's
  Timeline response for one channel legitimately includes another channel's configured Rules (e.g.
  a dual-sensor camera whose optical/thermal channels share one physical recording timeline), so
  the earlier channel check was hiding/mislabeling real data rather than filtering out a leak.
  Reported directly by the user with a real device's `eventrules.cgi?msubmenu=dynamicrules`
  response and a live screenshot: Channel 2's `Rule5`/`Rule6`/`Rule8`/`Rule9` (TD/Diff/MD) showing
  while Channel 1 was selected/queried are real Timeline results that belong on the rendered
  timeline, not a cross-channel leak. `resolveEventLabel()` now matches purely by Rule number, and
  `updateTimeline()` no longer filters `Results[]` by channel at all (the `eventAppliesToChannel()`
  helper is removed). `"Normal"` items are returned unchanged, never looked up, since they're not
  rule-triggered data. `onSelect` syncs
  Selected Time (GMT-aware) from the clicked item — **as of v2.0, this lives inside the Event
  Timeline widget itself** (`docs/event-timeline-component/SRS.md` FR-13:
  `#selected_start_date`/`#selected_start_time`/`#selected_has_end_time`/`#selected_end_date`/
  `#selected_end_time`, via `setSelectedTime()`), not the previous `#start_date`/`#end_date`
  (FR-7.4, retired) — the single "what will play" state shared by both this manual flow and FR-7.8's
  Calendar panel; a user directly editing those inputs raises `onSelectedTimeChange`, applying the
  same GMT-aware `player.startTime`/`endTime` update. As of v2.48, if the player is `PLAYING` at the
  time, this additionally sets `player.seekingTime = player.currentTimestamp` — `startTime`/
  `endTime`'s own setters never reach the device on their own (only `seekingTime` triggers
  `generateRTSPURL()`), so without this, editing Selected Time during active playback silently had
  no effect; re-seeking to the current position (not `startTime`) picks up the new range without
  jumping playback back to the start. **As of v3.02** a single click is no longer ignored while
  `PLAYING`: it updates Selected Time and the player's `startTime`/`endTime` (setters only), without
  seeking -- double-click still seeks; FR-6.9 v3.02 keeps that pick through Stop. **As of v3.11** a
  double-click always plays from what was double-clicked (the item's start, else the time under the
  pointer, which then becomes Selected Time with no end): stopped or paused, it presses Play; while
  `PLAYING` a session started with an end time is stopped and played again (a seek cannot leave the
  range that session was opened with), and only an open-ended session is seeked
  (`videoControl.ts`'s `canSeekInSession()`/`restartPlayback()`). **As of v3.16** a double-click on
  an entry of the event list (event-timeline FR-24) does the same as a double-click on that event's
  bar (event-timeline FR-28 calls the same `onDoubleClick` with the entry's item). As of v1.18 (preserved through the v2.0 move)
  this sets and enables **both** Start and End Time for every item, `"Normal"`-classed items
  included — a DEVIATION from `src/shared/`'s legacy behavior, which nulled `endTime` and disabled
  End Time specifically for `"Normal"`-classed items, with no documented rationale, even though
  `recording.cgi`'s Timeline response always carries a real `EndTime` for every result row
  regardless of `Type`. Reported directly by the user as unwanted; see `docs/window-ui/DESIGN.md`'s
  "Deviations from legacy behavior". A remount (every search) would otherwise reset Selected Time to
  the widget's own "now, no end" default — `playback.ts`'s `lastSelectedTime` persists and
  re-applies the last selection across each remount, and `clearSelectedTime()` (called by FR-7.8.6's
  channel-change reset) resets both it and the player's `startTime`/`endTime` back to that default.
  `updateTimeline()` also takes an optional second parameter, `onRangePresetSelect`, forwarded
  straight into `mountEventTimeline()` — supplied differently per caller (this module's own
  `onManualRangePresetSelect`, or `playbackCalendar.ts`'s Calendar-flow equivalent) so a preset click
  re-fetches through whichever flow's own search mechanism actually rendered the timeline being
  viewed, without `playback.ts` importing from `playbackCalendar.ts` (kept one-directional).
  `onDoubleClick` seeks the player, and
  `state.eventTimeline.setCustomTime()` (renamed from
  `state.visTimeline`) replaces the previous `addCustomTime()`/`setCustomTime()` calls — see
  `ontimestamp()` (FR-7.7). Reported directly by the user, who attached a reference screenshot of a
  different application's dark "ONVIF Timeline" view (a collapsible "ALL EVENTS" overview/zoom-
  scrubber row, per-type named detail rows, zoom controls) and, given a choice between reskinning
  `vis.Timeline`'s colors or a full custom rebuild, chose the full rebuild — `vis.Timeline` has no
  native overview/minimap concept to reskin that specific request onto (see
  `docs/event-timeline-component/MRD.md`). **The separate, unrelated `vis.Timeline` item-positioning
  bug** documented for v1.14/v1.15 (every item collapsing to the same pixel position in this app's
  real `#right_panel` layout, root cause never found — see `MEMORY.md`) **no longer applies to
  `src/shared-v2/`** as of this change, since it no longer uses `vis.Timeline` for this feature at
  all; the bug still lives on in `src/shared/`'s own untouched original, which is unaffected by this
  change and still uses `vis.Timeline`.
- **FR-7.7**: The player's `timestamp` event: both `live` and `playback` mode share one lazily-
  injected, read-only `#timestamp_date`/`#timestamp_time` pair (`updateTimestampReadout()`) kept in
  sync with the current position; `playback` mode additionally moves the timeline's custom-time
  marker, from that exact same `dateStr`/`timeStr` (**v2.18**, see below), while actually PLAYING —
  otherwise clears it (`updateTimestampReadout()`'s own `moveTimelineMarker` parameter, default
  `true`). **v2.2**: `playback` mode used to sync a separate, static `#seeking_date`/`#seeking_time`
  pair instead — unified into the same fields `live` mode uses, per the user's explicit request,
  since both were the same concept (a read-only current-position readout) under two different
  names/mechanisms for no functional reason. **v2.3**: `#timestamp_time`'s inline width widened to
  `160px` (legacy's own `min-width: 130px;width: 100px !important;` was too narrow to render the
  full `00:00:00.000` the `step="0.001"` millisecond field needs room for) — a deliberate deviation
  from legacy's sizing, not a port, requested directly by the user. **v2.4**: `#timestamp_date`
  likewise widened to `140px` (legacy's `100px` clipped the last digit of `2026-09-01`, visually
  leaving a trailing `-`). **v2.18**: the timeline marker's own Date used to be computed separately
  from this readout, via a parallel GMT-aware `moment` calculation (branching on `#use_gmt`/device
  type) in `ontimestamp()`'s own `'playback'` case — that computation could drift from what this
  readout itself displayed, leaving the marker positioned far from the actually-playing instant
  `#timestamp_date`/`#timestamp_time` correctly showed at the same moment. Reported directly by the
  user with a screenshot. Now sourced from `updateTimestampReadout()`'s own `dateStr`/`timeStr`
  instead — the same value already proven correct by the readout, moved inside
  `updateTimestampReadout()` itself per the user's explicit instruction, guarded by a new
  `moveTimelineMarker` parameter so the pre-existing "only while actually PLAYING" clearing
  behavior is preserved. Whether the reconstruction appends a trailing `'Z'` now depends on
  `#universaltime_checkbox` (`player.coordinatedUniversalTime`) — checked means this device's own
  timestamps are being treated as true UTC (append `'Z'`, matching `dateStr`/`timeStr`'s own origin:
  every caller splits a `'Z'`-suffixed `toISOString()` string), unchecked means local-styled digits
  instead, matching how the Event Timeline's own items already parse SUNAPI's bare, timezone-less
  `"YYYY-MM-DD HH:mm:ss"` wire format (`updateTimeline()`'s `new Date(timeline_element.StartTime)`,
  parsed as LOCAL time per standard JS Date parsing of an unsuffixed string — see
  `tools/mock-sunapi-server/server.js`'s `formatLocalSunapiTime()` comment, confirmed against a real
  device). An initial version of this fix always appended `'Z'` regardless of this checkbox, which
  the user caught live and had corrected to check `#universaltime_checkbox` explicitly — getting
  this wrong in either direction shifts the reconstructed instant by this machine's own UTC offset
  relative to how the surrounding items are positioned. **v2.20**: the `[FR-14]
  event_timeline_custom_time_hit -> ...` console log this used to emit on every move (added v2.18,
  per the user's own request to check the resolved marker Date live against the checkbox's state)
  is removed — it served its purpose diagnosing the FR-7.7.1 seek bug below and firing on every
  timestamp update (many times a second during playback) was pure noise once that diagnosis was
  done. Removed directly at the user's request. **v2.34**: `ontimestamp()`'s `'playback'` case now
  also calls `onPlayerFrameRendered()` (`videoControl.ts`) on every rendered frame — see FR-6.11
  v2.34 below; a step-button-availability fallback, not part of the timestamp-readout behavior
  documented above.
  **v2.94**: the player fires `timestamp` per decoded frame (tens to hundreds a second), more often
  than the screen paints. `ontimestamp()` now does the date math once (one `toISOString()`) and
  queues the result; one `requestAnimationFrame` callback (`flushPendingTimestampReadout()`) applies
  the newest queued value — readout, timeline marker, and the v2.34 `onPlayerFrameRendered()` call —
  so each runs at most once per painted frame. `updateTimestampReadout()` keeps its element refs
  (re-looked-up only once STOPPED has removed them) and skips writes whose value is unchanged;
  `updateStepButtonsEnabled()` writes `disabled` only on a change. `onstatechange()`'s STOPPED and
  PAUSED branches call `flushPendingTimestampReadout()` first: STOPPED reads the last position from
  `#timestamp_date`/`#timestamp_time` to reset `startTime`, and a frame still queued after either
  branch would otherwise redraw the cleared marker or re-create the removed readout. The drag-seek
  readout write (`onCustomTimeSeek`) discards a queued frame instead. Background tabs don't run
  `requestAnimationFrame`, so the readout catches up when the tab is shown (STOPPED/PAUSED still flush).
- **FR-7.7.1 — retired (v2.29).** `#iso_date_time_checkbox`/`onchangeisodatetime()` (`videoControl.ts`)
  and the underlying `player.useIsoTimeFormat`/`_useIso` property it wrote have both been removed.
  This requirement originally existed (v2.19) to work around a real camera seek bug in
  `@melchi45/rtsp-over-websocket`'s `seeking()`, but DESIGN.md v1.37 already established the actual
  fix landed entirely in that package and the checkbox's own wiring was "no longer load-bearing."
  A further review of every `_useIso`-gated branch in that package (requested by the user) found the
  flag's `true` state was a literal `// TODO: camera iso time style generate (legacy: unimplemented)`
  no-op for camera devices in `generateRTSPURL()` — checking the box could produce a URL with no
  start/end embedded in the path at all — and its only real effect for nvr devices (whether a
  millisecond fraction was included in the outgoing `rangeClock`) had no known reason to be
  configurable. `@melchi45/rtsp-over-websocket` now always behaves the way `useIsoTimeFormat: true`
  used to (drop the fraction; for camera, always the real implementation, never the TODO stub) — see
  that package's own `MEMORY.md` and `docs/player/01-elements-interface-exceptions.md`. See DESIGN.md's
  "Deviations from legacy behavior" for the closing entry.
- **FR-4.6.1 — retired (v2.30).** `#universaltime_checkbox` ("Coordinate UTC Time") and the
  underlying player `.coordinatedUniversalTime` property it wrote have both been removed, directly
  requested by the user as a follow-up to FR-7.7.1's `_useIso` removal above. Player
  `startTime`/`endTime`/`seekingTime` now normalize unconditionally to true UTC at the setter
  (`@melchi45/rtsp-over-websocket`'s `normalizeTimeInputToUtcIso()`, see that repo's `MEMORY.md`),
  making the checkbox's manual "is this already UTC?" toggle obsolete — every write site in
  `playback.ts` that used to branch on `player.device === 'camera'` when building `startTime`/
  `endTime`/`seekingTime` (`applyItemToSelectedTime()`, `onDoubleClick`, `onCustomTimeSeek`) now
  always writes `.toISOString()` unconditionally, and `onSelectedTimeChange` (manual date/time input
  edits) now writes a naive (no trailing `'Z'`) string instead of a `'Z'`-suffixed one, letting the
  player's own setter GMT-convert it correctly rather than having it wrongly trusted as literal UTC.
  UI display fields (Selected Time's date/time inputs) are no longer read back from the player after
  writing — that would now show UTC digits instead of local ones — they're computed independently
  from the original `item.start`/`item.end` via `moment(...).utcOffset(state.localGmtOffset)`
  instead. `updateTimestampReadout()`'s FR-7.7 marker-reconstruction logic (v2.18 above) no longer
  reads the removed checkbox either — it now takes an explicit `isUtcDigits` parameter each caller
  declares directly, since a single global toggle could never correctly describe both of
  `ontimestamp()`'s own branches (`timestamp.detail.local`, local digits, vs.
  `timestamp.detail.timestamp`, true UTC) in the first place. See DESIGN.md's "Deviations from legacy
  behavior" and `MEMORY.md` for the full rationale.
- **FR-7.8 (new, `src/shared-v2/` only — no equivalent in `src/shared/`): SUNAPI-driven Calendar
  search.** When both `#playback_radio` is selected **and** SUNAPI is On, `#playback_control_calendar`
  replaces `#playback_control` entirely (FR-7.1–FR-7.4's manual buttons/fields). **As of v2.51**,
  Playback search now always requires SUNAPI On — `#playback_control`/`#playback_control_calendar`/
  `#timeline`'s own wrapper (`#playback-calendar-timeline`) are ALL hidden whenever `isPlayback &&
  !isSunapiOn` (Playback mode with SUNAPI Off no longer falls back to `#playback_control`'s manual
  flow; that flow's own FR-7.1 "self-initializing a SUNAPI session if needed" convenience is retired
  — see that FR's own note and v2.51's history entry for the real bug this fixes). Live mode
  (`!isPlayback`) is unaffected either way — same as before. `updatePlaybackSunapiUIVisibility()`
  (`playbackCalendar.ts`) does this toggle, called from both `on_change_use_sunapi_client()`
  (`device.ts`, both its On *and* Off branches now) and `onchangeplaytype()` (`videoControl.ts`) —
  the three places that can flip any part of the "Playback AND SUNAPI-On" condition. As of v1.20,
  this function also hides `#timeline` (FR-7.6) whenever Play Type is switched to Live, and as of
  v2.51 whenever SUNAPI is Off — `#timeline` is a deliberate sibling of both `#playback_control`/
  `#playback_control_calendar` (see its own HTML comment) so switching *between* the manual/calendar
  sub-panels while still in Playback-with-SUNAPI-On mode never touches it, but nothing previously hid
  it when leaving Playback mode entirely (v1.20) or, until v2.51, when SUNAPI turned Off mid-Playback,
  so a Playback search's results stayed visible under now-hidden, empty search panels either way.
  v1.20 reported directly by the user, who noticed the Date fields hide correctly on switching to
  Live but the timeline didn't.
  - **FR-7.8.1 — Language**: `#event_rules_language` itself lives in the Device panel (next to
    `#is_android`), not inside `#playback_control_calendar` — `getDeviceInfo()` is called and its
    selection set to the response's `Language` field as soon as SUNAPI turns On
    (`device.ts`'s `on_change_use_sunapi_client()` → `initSunapiManager()`'s own `attributes.cgi`
    success handler → `playbackCalendar.ts`'s `fetchDeviceLanguage()`, **as of v2.21** — not fired
    directly from `on_change_use_sunapi_client()` itself, see that version's row below),
    regardless of Play Type, rather than waiting for this Calendar panel to first become visible —
    moved directly per the user's explicit request. FR-7.8.2's Rule fetch (below) still reads this
    same select's value once the Calendar panel does show; `initPlaybackCalendarPanel()` reuses
    `fetchDeviceLanguage()`'s own settlement as `runMonthSearch()`'s first-call barrier in place of
    fetching `getDeviceInfo()` itself (see that function's comment). The dropdown's *options* are a
    static 16-entry list (English, Korean, Chinese, French, Italian, Spanish, German, Japanese,
    Russian, Portuguese, Czech, Polish, Turkish, Dutch, Hungarian, Greek) — SUNAPI's own documented
    `attributes.cgi` `Language` parameter enum, not server-fetched (no endpoint returns "which
    languages does this device support" as a list).
  - **FR-7.8.2 — Rule**: `#event_rules_type`'s first, default option is always `"All"` (value
    `"All"`) — `getTimeline()`'s own `type` parameter already defaults to `"All"` when omitted
    (`SunapiManager.ts`'s `buildTimelineUri()`), so this is offered explicitly rather than requiring
    a specific rule to be chosen before searching. `getDynamicRules(language)`
    (`eventrules.cgi?msubmenu=dynamicrules`) is called and its `Rules` array populates the remaining
    options — **as of v2.35**, one option per configured Rule regardless of channel (an earlier
    design filtered to entries whose `EventSources[]` include the currently-selected channel,
    reverted after the user confirmed a real device's Timeline response for one channel legitimately
    includes another channel's configured Rules, e.g. a dual-sensor camera whose optical/thermal
    channels share one physical recording timeline — see FR-7.6's own v2.35 entry and MEMORY.md).
    Each option's `value` is `'Rule' + (Rule + 1)` — the
    Timeline endpoint's `Type=Rule<N>` numbering is 1-based, one higher than `getDynamicRules()`'s
    own 0-based `Rule` field (e.g. `Rule: 0` → `Type=Rule1`) — this is exactly what `getTimeline()`'s
    `type` parameter expects (confirmed against a real device's
    `recording.cgi?msubmenu=timeline...&Type=Rule1` request — see `MEMORY.md`) — and its *label* is
    the rule's own `RuleName` (the user-configured display name, e.g. `"움직임 감지 (CH1)"`), falling
    back to `"Rule " + (Rule + 1)` only if `RuleName` is absent. Changing
    `#event_rules_language` re-fetches with the new language and repopulates this dropdown; changing
    the channel selector (`#channel`) also re-fetches (`refreshRuleSelectForChannelChange()`) to stay
    in sync with `resetPlaybackSearchStateForChannelChange()`'s own channel-change reset, even though
    the resulting option list is no longer channel-scoped as of v2.35. (An earlier design built this list from
    `getDynamicRulesOptions()`+`getDynamicRules()` merged by `EventSources[].Type` instead — real
    device testing showed the Timeline endpoint doesn't accept that `Type` value at all, only
    `Rule<N>`, so that design was retracted in favor of the one described here.)
    **As of v1.23**, `#event_rules_type`'s field lives inside `#calendar_search_area`, not in its own
    field-row next to `#event_rules_language` — it's a Timeline search filter, not a device-wide
    setting like Language. It shows/hides together with that container: hidden until FR-7.8.4's month
    search first resolves (same as every field after it), and hidden again by FR-7.8.6's channel-
    change reset — populating its *options* (`getDynamicRules()`) is unaffected either way, since that
    never depended on visibility. Reported directly by the user. (**As of FR-15**,
    `docs/event-timeline-component/SRS.md` v2.11, Overlapped Id itself is no longer a sibling field in
    `#calendar_search_area` — it moved into the shared Event Timeline widget's own toolbar, populated
    independently of this container's visibility; see FR-7.8.4 above.)
    **As of v1.24**, `#event_rules_type` also has its own `change` listener: selecting a different
    Rule immediately re-runs `getTimeline(from, to, channel, overlappedId, newRuleType)` for whatever
    date range is already set, with `overlappedId` read from the shared widget's own current selection
    (**as of FR-15**, `state.eventTimeline?.getOverlappedId()` when it's still a member of the last-
    fetched list, else that list's own default — see `docs/event-timeline-component/DESIGN.md`; was a
    direct `#calendar_overlapped_id` DOM read before that move). This runs via a new
    `runCalendarTimelineSearch()`, factored out of FR-7.8.5's `runOverlappedAndTimelineSearch()` so a
    Rule change doesn't also redundantly re-fetch Overlapped Id, which doesn't depend on `Type`, and
    redraws `#timeline`
    (FR-7.6) from the response — previously the Rule dropdown only took effect on the *next* day
    click, leaving whatever was already on screen stale until then. No-ops silently if nothing has
    been searched yet this panel-visible session — **as of v2.0**, tracked as
    `playbackCalendar.ts`'s own internal `currentCalendarSearchRange` module state (`null` until the
    first day/preset click) rather than reading back from `#calendar_start_date`/`#calendar_end_date`
    (retired along with FR-7.4's manual-flow equivalent, see FR-7.4/FR-7.8.4/FR-7.8.5/FR-7.8.6 below).
    Reported directly by the user with the real `recording.cgi?msubmenu=timeline...&Type=All`
    request that should have reflected the newly-selected Rule instead.
  - **FR-7.8.3 — Calendar**: `mountCalendar()` (`src/component/calendar/` — see
    `docs/calendar-component/`) mounts on the current year/month into `#playback_calendar`,
    immediately followed by a month search (FR-7.8.4) for that month. The component's own prev/next
    navigation re-triggers a month search for the newly-shown month.
  - **FR-7.8.4 — Month search**: `getCalendarSearch(YYYY-MM, channel)` is called for whichever month
    the Calendar is showing. The very first call each time the panel is (re-)shown waits for
    `getDeviceInfo()` (FR-7.8.1) to settle first, rather than firing concurrently — see
    `runMonthSearch()`'s own comment and `MEMORY.md` for why: a real, confirmed race in the vendored
    `@melchi45/rtsp-over-websocket` library's digest-auth retry counter otherwise intermittently
    401s whichever of the two "cold" requests loses the race, reported directly by the user against
    a real device. Subsequent month navigation isn't delayed, since the digest challenge is cached
    by then. Its `CalenderSearchResults` bitmask is parsed by
    `parseRecordedDaysFromCalendarSearch()` (exported from `playback.ts` — the exact per-day-bitmask
    logic FR-7.2's `search_date()` already has, factored out so both stay byte-identical in
    behavior) into a list of days-of-month with recordings, passed to the Calendar controller's
    `setHighlightedDays()` (`search_date()` itself is retired as of v2.0, FR-7.2 above — its
    per-day-bitmask parser lives on as this shared export). Once this resolves (regardless of
    whether any day has recordings), the Rule control becomes visible —
    `#calendar_search_area`, containing `#event_rules_type` (its own id, separate from FR-7.1's
    manual panel, so the two panels' own ids/behavior stay untouched of each other). **As of FR-15**
    (`docs/event-timeline-component/SRS.md` v2.11), Overlapped Id itself is no longer part of
    `#calendar_search_area` at all — it moved into the shared Event Timeline widget's own toolbar
    (`#overlapped_id`), the same single-canonical-control move FR-7.6/FR-7.4 already did for Selected
    Time, so it's populated once a day/preset search actually resolves (`#timeline` mounts), not
    alongside the Rule dropdown's own reveal. **As of v2.0**, Manual Start/End Time is no longer part
    of this reveal at all — it moved into the shared Event Timeline widget as Selected Time (FR-7.6/FR-7.4),
    populated only by clicking a rendered item, not by this month search or a day click.
    As of v1.21, `channel` selector changes (`#channel`, `device.ts`'s `changechannel()`) also
    re-trigger this month search for whichever month/year the Calendar is currently showing —
    `getCalendarSearch()`'s highlighted-recorded-days data is channel-scoped, so without this,
    switching channels while this panel is visible left the highlighted days stuck showing the
    *previous* channel's recordings until the user manually navigated the month.
    **As of v1.22**, this was folded into a broader `resetPlaybackSearchStateForChannelChange()`
    (`playbackCalendar.ts`, replacing v1.21's narrower `refreshCalendarSearchForChannelChange()`),
    since a channel change invalidates more than just the highlighted days — see the new "Channel
    change during Playback" subsection below for the complete 5-part scenario, reported directly by
    the user. This month re-search itself now passes `revealSearchArea: false` to `runMonthSearch()`
    (a new parameter, default `true` for every pre-existing caller/behavior) so the re-fetch doesn't
    undo that same reset's hiding of `#calendar_search_area` — there's nothing yet to reveal for the
    new channel until a day is clicked again.
  - **FR-7.8.6 — Channel change during Playback (new, v1.22).** Reported directly by the user as a
    complete 5-part scenario for whenever `#channel` changes while Play Type is Playback:
    1. This Calendar's highlighted-recorded-days data refreshes for the new channel (FR-7.8.4 above).
    2. `#timeline` (FR-7.6) hides, regardless of which Playback search UI populated it.
    3. Overlapped Id resets to empty and its UI hides.
    4. Selected Time (FR-7.6/FR-7.4; Manual Start/End Time at the time this was originally written)
       resets to its "now, no end" default and its UI hides.
    5. The player (`state.getSelectedPlayer()`) stops — it may still be playing/paused on the
       *previous* channel's recording.

    All five are handled by one new function, `resetPlaybackSearchStateForChannelChange()`
    (`playbackCalendar.ts`), called unconditionally from `device.ts`'s `changechannel()` (it gates
    itself internally, matching this file's existing convention). It first checks Play Type is
    Playback (no-op otherwise); if so, items 2 and 5 run regardless of SUNAPI state — `#timeline`
    and the player are shared by both Playback search UIs (this Calendar panel and FR-7.1's manual
    flow) — then items 1/3/4 run only if this Calendar panel is actually visible (SUNAPI On):
    `playbackCalendar.ts`'s own cached `currentOverlappedIds` list resets to `[]` and the shared
    Event Timeline widget's Overlapped Id select is cleared (`state.eventTimeline?.setOverlappedIds([])`,
    **as of FR-15**, `docs/event-timeline-component/SRS.md` v2.11 — was
    `#calendar_overlapped_id`/`#calendar_overlapped_id_span` removal before that move),
    `currentCalendarSearchRange` clears (v2.0 — was `#calendar_start_date`/etc. before FR-7.4's move
    into Selected Time), `#calendar_search_area` hides, the Calendar's selected-day highlight clears
    (`setSelectedDay(null)`), the player's `overlappedId` resets (`0`), `clearSelectedTime()`
    (`playback.ts`, v2.0) resets Selected Time and the player's `startTime`/`endTime`, and finally
    FR-7.8.4's month search re-runs (`revealSearchArea: false`) for the new channel. Since Overlapped
    Id is now the shared widget's own single control (FR-15), this same reset also covers FR-7.1's
    manual flow — there's no longer a separate manual-flow Overlapped Id state to reset independently.
    **v2.28 real bug fix**: item 5's `state.getSelectedPlayer().stop()` call is now individually
    `try`/`catch`-guarded — `stop()` throws `RTSPOverWebSocketError` 0x1000 ("player object is not
    exist") whenever Play was never clicked yet for the current device (the element's internal player
    instance is only created lazily inside `play()`), and that throw was previously caught by this
    whole function's own outer `try`/`catch`, silently skipping every step *after* it — including
    item 1's `getCalendarSearch()` re-fetch, so the Calendar's highlighted days never actually
    refreshed for the new channel. Reported directly by the user: `recording.cgi`'s
    `msubmenu=calendarsearch` request never fired after a channel change.
  - **FR-7.8.5 — Day click**: only reachable for a highlighted (has-recordings) day. As of v1.23,
    unconditionally re-shows `#calendar_search_area` first (`display: ''`) — defensive, since a day
    stays clickable independently of that container's own visibility, and FR-7.8.6's channel-change
    reset deliberately leaves it hidden until the next month navigation; without this, a day click
    right after a channel change (no month nav in between) would populate Rule into a still-hidden
    container, invisible to the user (Overlapped Id itself, as of FR-15, populates into the shared
    `#timeline` widget's own toolbar instead, independent of `#calendar_search_area`'s visibility).
    **As of v2.0**, computes the clicked day's
    `00:00:00`-`23:59:59` range and passes it directly into `runOverlappedAndTimelineSearch(from,
    to)` (no longer written into `#calendar_start_date`/etc., retired — see FR-7.4) — the function
    also tracks it as `currentCalendarSearchRange` (FR-7.8.2's own no-op guard reads this) and, once
    it settles, calls `getOverlappedIdList(from, to, channel)`, and once *that* settles,
    `getTimeline(from, to, channel, overlappedId, ruleDropdownValue)` — sequenced, not fired
    concurrently the way FR-7.1/FR-7.3's own equivalent pattern does; see `MEMORY.md` for why
    (a real, confirmed digest-auth race in the vendored `@melchi45/rtsp-over-websocket` library,
    reported by the user against a real device). Caches the fetched `OverlappedIDList` (as of FR-15,
    `docs/event-timeline-component/SRS.md` v2.11, in the module-level `currentOverlappedIds`, no
    longer DOM-built into `#calendar_overlapped_id_area`) and passes it straight through to FR-7.6's
    existing `updateTimeline()` (its `overlappedIds` parameter), which renders into the *same shared*
    `#timeline` widget's own toolbar Overlapped Id select, passing `onCalendarRangePresetSelect` as its
    `onRangePresetSelect` — **v2.0**: a subsequent 1H/6H/1D/1W/1M/1Y click on that timeline re-runs
    this same Overlapped Id + Timeline sequence for `[now-preset, now]` instead of the clicked day's
    own range, via that same `runOverlappedAndTimelineSearch()`.

  - **FR-7.8.7 — Superseded replies (new, v2.94).** Each search takes a generation number when it
    starts and applies its reply only if no newer search of the same kind started meanwhile:
    `monthSearchSeq` for FR-7.8.4's month search, `timelineSearchSeq` for the Overlapped Id →
    Timeline chain (FR-7.8.5 day/preset clicks and FR-7.8.2's Rule-change re-search). A superseded
    Overlapped Id reply also skips its own `getTimeline()`, so rapid clicks send one Timeline request,
    not one per click. FR-7.8.6's channel reset bumps `timelineSearchSeq` so an old channel's reply
    in flight can't repopulate the new channel's timeline. Requests are not aborted —
    `SunapiManager` takes no `AbortSignal` — so a late reply still arrives and is ignored. FR-7.1's
    manual flow (`playback.ts`'s `runManualTimelineSearch()`) uses its own `manualTimelineSearchSeq`
    the same way.
  - **FR-7.8.8 — Search cache (new, v2.96).** `modules/searchCache.ts`'s `cachedSearch()` keeps
    successful replies keyed by device address, channel, request kind and every parameter:
    `calendarsearch` per month (FR-7.8.4), and `overlapped`/`timeline` for a day click's fixed range
    (FR-7.8.5) and a Rule change on that range (FR-7.8.2). Preset ranges (`[now - preset, now]`) and
    FR-7.1's manual flow bypass it — their keys would never repeat. A range ending in the past is kept
    10 min, one reaching the present 30 s (the camera is still recording into it); at most 64 entries,
    least recently used dropped first. `device.ts`'s `initSunapiManager()` clears it at the start of
    every (re)connection (host/port/protocol/credential change, Connect, SUNAPI On). A cache hit sends
    no request, so it also avoids the digest-auth race FR-7.8.4/FR-7.8.5 sequence around. FR-7.8.7's
    generation checks apply to cached replies the same way.
  - **FR-7.8.9 — Collapsed calendar (new, v2.98).** Until a day is picked the calendar shows inline,
    as before. A day click (FR-7.8.5) adds `.calendar-collapsed` to `#playback_control_calendar`: the
    panel shrinks to `#playback_calendar_toggle` (calendar icon + `YYYY-MM-DD` + ▾, `aria-expanded`,
    `aria-controls="playback_calendar_popup"`), and `#playback_calendar_popup` — the same
    `#playback_calendar` and `#playback_calendar_legend`, ids unchanged — becomes a popup below it,
    shown with `.calendar-open`. The button toggles it; a day pick, Escape (focus back to the button)
    or a pointerdown outside the panel closes it; month navigation inside keeps it open. Opening from
    the keyboard (`click` with `detail === 0`) focuses the selected day (else the first day with
    recordings); a mouse open leaves focus alone; both use `preventScroll`. FR-7.8.6's channel reset
    clears the picked day and expands the calendar again; leaving the Calendar flow closes the popup.
    Escape closes the popup on `keydown`. (Until v3.04 its `keyup` was also stopped at the panel,
    because the player toggled fullscreen on every document-level Escape `keyup`; rtsp-over-websocket
    1.1.20 no longer handles Escape, REQ-PLY-149.) CSS is in `playback-ui.css`
    (`window.css`'s row rules are shared with `src/shared/`). Since FR-2.9 (v2.99) `#timeline` is no
    longer in this row, so collapsing now only saves the Video tab's height.
- **FR-7.9 (v2.91, `src/shared-v2/` only): Playback UI.**
  1. **Transport.** `#backward`/`#forward`/`#speed` and a new `#go_live` button sit in
     `#playback_transport` inside `#live_control`, right after Resume, shown only in Playback
     (`updatePlaybackSunapiUIVisibility()`). Step buttons are icons with `aria-label`/`title`
     "Step back one frame"/"Step forward one frame"; their behavior (FR-6.11) is unchanged.
  2. **Go Live.** Switches Play Type to Live and presses Play. If the player is not STOPPED it is
     stopped first, and the switch waits for its STOPPED `statechange` (so FR-6.9's Playback STOPPED
     handling still runs), with a 5 s fallback. Play is pressed only when `#play_button` is enabled.
  3. **Position readout.** `#timestamp_date`/`#timestamp_time` keep their values (FR-7.7) but are
     hidden; `#timestamp_readout` shows `YYYY-MM-DD HH:mm:ss.mmm` (plus ` UTC` when the player gave
     only UTC digits). Native time inputs render per browser locale (e.g. "오후 12시00분32.736초").
     Removed on STOPPED together with the inputs.
  4. **Bestshot filter.** ~~`#playback_video_controls` holds only BestshotFilter (FR-6.13), titled
     "Playback filter".~~ **v2.95**: the field (`#bestshotfilter_info`, ids unchanged) sits in the Play
     Type row right after Show AI Bestshot, which it narrows — it is a player display filter
     (`bestshotfilter` attribute), not a timeline search filter. Still Playback-only (`hidden` in
     Live); `#playback_video_controls` is removed.
  5. **Calendar legend.** `#playback_calendar_legend` under the calendar: Recording / Selected / No
     recording, using the calendar's own colours.
  6. **FrameDrop** (`#framedrop_info`) is hidden in Playback (it is a live-latency control). I Frame
     Only stays and works since v2.92 (FR-6.4).
  7. Event Timeline presentation: `docs/event-timeline-component/SRS.md` FR-17; **v2.97**: search
     presets and zoom are two labelled groups, Reset is "Fit" in the Zoom group (FR-19).
  8. **One-row timeline toolbar (v3.05).** The Event Timeline's toolbar fits one row at its usual
     width in `#playback_dock` and the overview strip reads as a day minimap:
     `docs/event-timeline-component/SRS.md` FR-22. Step 1 of 3 of the approved redesign; steps 2
     (lane sub-labels and an item tooltip) and 3 (event list, previous/next event) follow.
  9. **Row sublabels and hover card (v3.06).** `playback.ts`'s `updateTimeline()` gives each
     detail row a sublabel -- `<event type> · <count>` for a Rule row, `Recording · <count>` for
     Normal -- and each item a `detail` line, `<event type> · Rule<N> · CH<n>`
     (`describeRule()`). The event type is the configured rule's (`state.dynamicRuleEntries`, same
     `Rule<N>` = `Rule` + 1 offset as the label) `EventSources[].EventName_<Language>`, else
     `getDynamicRulesOptions()`' `Type_<Language>` for that source's channel and `Type`, else the
     raw `Type`; several sources join with " + ". `refreshEventRules()` now also fetches
     `getDynamicRulesOptions(language)` into `state.dynamicRuleOptions`; a failure only loses that
     fallback. A Rule with no cached entry shows its count alone and no detail line.
     `docs/event-timeline-component/SRS.md` FR-23.
  10. **Event list and previous/next event (v3.07).** `updateTimeline()` mounts the timeline with
     `eventList: true` and marks the Normal row `listed: false`, so the list beside the rows names
     each Rule item in the zoom window by its RuleName (the row label), with its start time and
     duration, and ‹ › step from one event to the next. Picking an entry or stepping selects the
     item exactly as a click on its bar does (Selected Time, and a seek while PAUSED/STOPPED,
     FR-7.6), panning the window to it first when it lies outside. At the timeline's usual width in
     `#playback_dock` (at most 900 px) the list is collapsed and the "Events" toggle under the row
     labels opens it; wider, it shows by default. `docs/event-timeline-component/SRS.md` FR-24.
  11. **Design layout (v3.08).** The timeline follows the approved design (proposal D): the overview
     row, labelled "Overview" / "Drag the window to zoom", sits above both the event list and the
     lanes with tick labels under it; list entries show the time of day (`HH:mm:ss`, in the same zone
     as the axis: `formatClock` beside `formatTick`) and the list header the zoom window's range;
     lanes are taller with a colour dot before each RuleName and gridlines at the axis ticks; the
     playhead's time label sits above the lanes. `docs/event-timeline-component/SRS.md` FR-25.
  12. **Design toolbar (v3.09).** One row, as in the approved design: the start date and a
     "Selected time" chip (start time and an end button), Rule and Overlapped Id on the left;
     previous/next event with the event-list toggle, the presets and the zoom buttons on the right.
     Has End Time and the end date/time are in a popover opened from the chip's end button, which
     shows the end time while one is set (an item click sets one, FR-7.6). Nothing about what plays
     changes. `docs/event-timeline-component/SRS.md` FR-26.
  13. **Design match (v3.12).** Checked on a real camera (widget ~850 px) against the approved design:
     the overview row is "Day overview"; ticks are round times in the playback zone
     (`formatAxisLabel` = `formatPlaybackTime` with `HH:mm:ss`/`HH:mm`/`MM-DD`,
     `utcOffsetMinutes` = `playbackDisplayOffsetMinutes()`), so a day reads 00:00 06:00 12:00 18:00
     24:00; a Rule's lane colour follows its event kind (its first `EventSources` `Type`: motion,
     audio, face, defocus/tamper, object/video analysis), else the Rule-number palette; with nothing
     playing or paused, selecting an event (bar, list, previous/next, double-click on empty track)
     moves the playhead to it, so the orange line and its time mark where Play starts. Lane names are
     the rules' `RuleName` from `dynamicrules` (a camera whose rule is still named "Rule12" shows
     that). `docs/event-timeline-component/SRS.md` FR-27.

- **FR-7.10 (v3.11, `src/shared-v2/` only): Playback times are device wall-clock time.**
  1. When `#use_gmt` is checked (a camera's `date` info sets it, with `#timezone` = its offset),
     every Playback time shown or entered is the device's wall clock: the timeline extent and axis
     ticks, item positions, list entries and the window range, the playhead readout and Selected
     Time. Otherwise the browser's own offset (`state.localGmtOffset`) is used, as before.
  2. A zone-less time string from the device (Timeline `StartTime`/`EndTime`, the search range
     itself) is read in that zone, never in the browser's zone. A string with `Z` or an offset is
     taken as the instant it names.
  3. Camera searches send the device's own digits (`YYYY-MM-DD HH:mm:ss`): the player package
     strips `T`/`Z` from `FromDate`/`ToDate` for cameras and the camera reads them as local time. A
     Calendar day searches `00:00:00`–`23:59:59` of that day on the device. NVR searches with an
     offset send UTC (`YYYY-MM-DDTHH:mm:ssZ`).
  4. Selected Time is handed to the player as an instant (ISO UTC) when an offset is known, else as
     the zone-less `YYYY-MM-DDTHH:mm:ss` the player converts itself.
  5. Verified on a real camera (TNM-C2712TDR, KST): the day's timeline runs 00:00:00–23:59:59, a list
     entry and the Selected Time it sets read the same digits, and the video OSD matches the
     readout. `modules/playbackTimeZone.ts`.
  6. (v3.47) A search made while the device is still connecting waits until the connection has
     finished, because the device's zone is known only then. The newest search wins; a failed
     connection or a channel change drops it.
- **FR-7.11** (`src/shared-v2/`-only, v3.20): **Bookmarks.** `#bookmark_button` (Playback only) opens a
  dialog that adds the current position with a note and lists all bookmarks, newest recording first.
  - The position is the last one the connected device and channel reported, fixed when the dialog
    opens. Without one, adding is disabled.
  - **Go to** plays from the bookmark with no end, like FR-7.6's double-click. It is disabled for
    another device or channel; its tooltip names the one to connect to.
  - Stored in `localStorage['wisenet-playback-bookmarks']` (UTC time, device address, channel, note; at
    most 2,000). **Export CSV** saves them; there is no import.

## FR-8: Audio

- **FR-8.1**: `#unmute`/`#mute` call the player's `.unmute()`/`.mute()`, only when currently in the
  opposite state and playing. **As of v2.52**, `#unmute`/`#mute` are also mounted as a `mountSwitch()`
  button-group (`#mute_toggle`, `data-value="unmuted"`/`"muted"`) — same segmented-pill look as
  `#sunapi_toggle`/`#play_type_toggle` — a purely visual/CSS change, the two buttons' own existing
  click listeners are unchanged. `onchangemute()` (FR-8.4) additionally syncs this switch's active
  state via `SwitchController.setValue()`, so a device-driven mute change (not just a click) is
  reflected visually too. **v2.53**: `setupAudio()` explicitly sets this switch's initial active
  state to `'muted'` right after mounting — `mountSwitch()`'s own button-group default (the *first*
  option, "Unmute", when neither button starts with an `active` class) didn't match
  `@melchi45/rtsp-over-websocket`'s `MediaRouter.ts` `_mute` field, which itself defaults to `true`
  (muted). Requested directly by the user as part of a fuller Mute/Unmute/Talk lifecycle spec — see
  FR-8.6's v2.53 rewrite.
- **FR-8.2**: `#volume` writes player `.volume`, only while unmuted and playing.
- **FR-8.3**: `#audio_shift` writes player `.audioshift`.
- **FR-8.4**: The player's `changemute` event toggles Unmute/Mute/Volume/GetAudioVolume disabled
  state per `event.detail.status` and re-syncs `#volume`/`#getaudiovolume`; `changevolume` syncs
  `#getaudiovolume`/`#volume` from `event.detail.volume`. **v2.53**: no longer also toggles `#talk`'s
  disabled state — see FR-8.6.
- **FR-8.5**: All audio controls start disabled and are only enabled by the `PLAYING` branch of
  FR-6.9 / by FR-8.4 (`#talk` excepted as of v2.53 — see FR-8.6, which owns its enablement
  independently).
- **FR-8.6 (v2.52; enablement rewritten v2.53)**: `#talk`, previously a "Known dead control" (no
  listener, `.checked` never read — see that section below), is wired: relabeled "Talk:" and mounted
  as a `mountSwitch()` segmented Off|On switch (`#talk_toggle`), same style as `#sunapi_toggle`. **As
  of v2.54**, restyled again to a single color-changing microphone icon (`variant: 'icon-toggle'`,
  `docs/switch-component/SRS.md` FR-14) instead of the Off|On pill — see that entry for why.
  `changetalk()` calls the player's `talk(flag: boolean)` method — an `'audioOut'` control command
  (`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket.ts`), not a gettable/settable property the
  way `GMT`/`startTime` are — gated on `isplay`. **v2.53, real bug fix**: `#talk`'s `disabled` state
  is no longer tied to mute status (FR-8.4) at all — it's now set directly in `onstatechange()`'s
  `PLAYING` case (FR-6.9, `videoControl.ts`), `disabled = playType !== LIVE`, and stays `disabled =
  true` from page load (FR-8.5) and through every non-`PLAYING` state (`STOPPED` already explicitly
  disabled it; `PAUSED`/`STEP` don't touch it, so it keeps whatever `PLAYING` last set). Requested
  directly by the user with the following full spec, reported after finding that clicking Mute/Unmute
  triggered an unexpected full RTSP TEARDOWN+reconnect (root-caused as `talk()`'s own `'audioOut'`
  path, `open(null, audioOutStatus)` → `close()`+`startStreaming()` in
  `@melchi45/rtsp-over-websocket`'s `StreamPlayer.ts` — real, but unrelated to Mute/Unmute, whose own
  `'audioIn'` path never touches `RtspClient`/reconnects at all): page load — `#unmute`/`#mute`
  disabled, default state Muted (FR-8.1 v2.53); connect + Play — `#unmute`/`#mute` enabled, still
  Muted (unchanged from FR-6.9's existing `el.ismute`-gated enable, only `#unmute` becomes clickable);
  Unmute — purely local (`'audioIn'`, no reconnect), plays the camera's incoming RTP audio; Talk —
  disabled at page load, enabled only once Live mode is actually `PLAYING`, disabled again for
  Playback; turning Talk On during Live playback starts the real RTSP-level 2-way-audio connection
  (the TEARDOWN+reconnect is expected *there*, not from Mute/Unmute). `src/shared/window.ts` is
  **not** updated to match (out of scope — the user's explicit prior instruction this session was not
  to touch that tree).
- **FR-8.7 (v2.55)**: SIP call support, `src/shared-v2/`-only, requested directly by the user for
  SIP-capable devices. `@melchi45/rtsp-over-websocket`'s `SunapiManager` (a new `EventTarget`
  subclass as of this version) detects `Network/Support/SIP` — XML `attributes.cgi` via
  `XmlParser.parseAttributeSection()`, JSON via a flat `SIP`/`SIPSupport` key — during `init()`, and
  if supported, polls `network.cgi?msubmenu=sipcall&action=check` every 500ms, dispatching a
  `sipstatechange` `CustomEvent` (`{supportSIP, callState, testCallState}`) whenever either state
  value actually changes. `initSunapiManager()` (`device.ts`) additionally reads
  `SunapiManager.supportSIP` directly right after `init()`/`NativeSunapiClient.initDevice()`
  resolves and calls the new `sipCall.ts` module's `applySipSupport()` — the poll's own
  change-detection means the very first poll after connecting (both states still `Idle`, the
  default) fires no event, so the initial UI flip can't rely on the event alone. **Real bug, fixed
  2026-09-11** (see History v2.56): SIP detection only ran via `init()`'s own internal
  `attributes.cgi` call, so it never ran at all on the native-TLS-proxy path (FR-4.8,
  `NativeSunapiClient.initDevice()` bypasses `init()` entirely) — `SunapiManager.detectSipSupport()`
  was made public in `@melchi45/rtsp-over-websocket` and `initSunapiManager()` now calls it directly
  with the already-resolved `attributes` right before reading `supportSIP`, on both paths (a
  harmless idempotent re-run on the plain `init()` path, the only way it ever runs at all on the
  proxy path). When `supportSIP` is true, `#talk_toggle`'s field is hidden
  and a new `#sip_call_field` (4 icon buttons: Call/Ringing/Refuse/Disconnect, `.ws-icon-btn` in
  `switch.css` — hand-rolled, not `mountSwitch()`, since this is a 4-state machine rather than an
  on/off/N-way switch) is shown instead. All 4 use the identical phone-receiver glyph, distinguished
  only by color (Call `var(--accent)` blue, Ringing `var(--success)` green, Refuse/Disconnect
  `var(--danger)` red) — an earlier version used a bell glyph for Ringing and an X for Refuse
  (closer to the original spec text's own "Ringing"/"Refuse" wording), which the user corrected live
  after actually seeing it rendered: every SIP call icon should be phone-shaped. State machine
  (`sipCall.ts`'s `renderSipCallState()`):
  `CallState==='Ringing'` or `TestCallState==='Trying'` → show Ringing+Refuse; `CallState==='Call'`
  → show Disconnect alone (an earlier version also showed a separate "Called" status badge
  alongside it — the user corrected this live, once actually seeing it rendered, to Disconnect only);
  otherwise (`Idle`/`None`, treated identically) → show only Call (start). Click handlers: Call →
  `SunapiManager.startSipCall()` (`CallRequest=StartVMS`); Ringing → the existing RTSPOverWebSocket
  `talk(true)` directly (not routed through the now-hidden `#talk` checkbox/`changetalk()`, which
  stays reserved for the non-SIP path); Refuse and Disconnect → `SunapiManager.stopSipCall()`
  (`CallRequest=StopVMS` — the same wire command serves both, per the SIP spec this was written
  against). `TestCallState` transitioning into `Success`/`Failure` (not just remaining there on
  later polls) additionally shows a one-shot `popup()` toast. Disconnect (and, symmetrically, the
  call ending on its own — the remote side hanging up, `CallState` leaving `'Call'` on a later poll
  without any button click) also stops the `talk()` RTSP session started when Ringing was answered
  (`stopTalkIfActive()`), requested directly by the user — ending the SIP call must end the 2-way
  audio session too, not just the SIP signaling. On the rising edge into `CallState==='Call'`, the
  player is also unmuted and Volume raised to max (`ensureAudioMaximizedForCall()`), also requested
  directly by the user — once, not every 500ms poll while the call stays connected, so a user
  re-muting or lowering volume mid-call isn't fought on the next poll. This unmute/volume step
  waits for the player's own `isplay`/next `'statechange'` `PLAYING` event rather than applying
  immediately: a real bug, reported directly by the user, where applying it right on the
  `CallState` transition raced `talk()`'s own reconnect (`answerCall()` → `open(null,
  audioOutStatus)` → `close()`+`startStreaming()`) — `unmute()` landed and updated the UI, but the
  in-flight reconnect then reset `MediaRouter.ts`'s own `_mute` default (`true`) underneath it,
  leaving the switch showing "Unmute" while the camera's audio was still actually silent. Verified
  with a Playwright spec (`tests/window-ui-equivalence/sip-call.spec.ts`) against
  `tools/mock-sunapi-server/`'s extended `network.cgi`/`sipcall` fixture (an in-memory state
  machine: `action=check` reads current state, `StartVMS` flips to Ringing then auto-advances to
  Call after ~2s, `StopVMS` resets to Idle) covering both the Refuse-while-Ringing and the full
  answer→Call(Disconnect only)→Disconnect paths (including the unmute/max-volume and
  talk-stop-on-Disconnect assertions), `talk()`/`unmute()`/`volume` stubbed the same way FR-8.6's
  own test stubs `talk()`. `src/shared/window.ts` is **not** updated to match (out of scope —
  untouched per this session's scope constraint). Three assumptions are explicitly unverified
  against real SIP hardware (flagged, not blocking): the JSON-response SIP capability key name, the
  `CallState`/`TestCallState` field names/shape, and treating `None` identically to `Idle`.
  **v3.59:** the first `TestCallState` that a device reports after connecting is only remembered: it is the result of its last test call,
  which can be days old (issue #170, a TID-600R).
- **FR-8.8 (v2.57)**: Temperature context-menu group capability wiring, requested directly by the
  user, `src/shared-v2/`-only. The actual "Temperature"/"Coordinate" context-menu group and its
  Min/Max box-temperature overlay (red Max / blue Min dots) live entirely inside
  `@melchi45/rtsp-over-websocket`'s `<rtsp-over-websocket>` element (see that repo's own
  `docs/player/10-onvif-metadata-overlay.md` REQ-PLY-119/120) — this app's own responsibility is
  just reading `attributes.cgi`'s per-channel `Eventsource/Support/BoxTemperatureDetection`
  capability flag for whichever channel is actually connected and setting it onto the player
  element's new `temperatureDetection` property, mirroring how `player.android` is already set
  from `IsAndroid`. `initSunapiManager()` (`device.ts`) computes the connected channel's 0-based
  index (`#channel`/`<rtsp-over-websocket channel="...">` is 1-based) and calls a new
  `detectTemperatureDetectionSupport(attributes, channelIndex)` right alongside the existing
  `applySipSupport`/`detectSipSupport` calls, using the same already-resolved `attributes` value.
  Confirmed live against a real TNM-C2712TDR thermal camera: `attributes.cgi` returns raw XML
  (`<group name="Eventsource"><category name="Support"><channel number="N"><attribute
  name="BoxTemperatureDetection" type="bool" .../>`), parsed via
  `XmlParser.parseAttributeSectionByChannel()` — the same `@melchi45/rtsp-over-websocket` class
  `SunapiManager` itself uses internally, now also exposed as a `window.XmlParser` global via
  `legacy-globals-bridge.js` (`src/common/scripts/`, shared by both `dist/` targets) specifically
  for this. The JSON-response candidate-key branch (for a device whose `attributes.cgi` returns
  parsed JSON rather than XML, mirroring `SunapiManager.detectSipSupport()`'s own dual-shape
  handling) is an **unverified guess**, flagged the same way that method's own JSON branch already
  is — no existing code in this repo documents attributes.cgi's per-channel JSON shape at all.
  Companion `@melchi45/rtsp-over-websocket` change: `SunapiManager.detectSipSupport()`'s neighbor
  gap doesn't apply here since this capability isn't derived by `SunapiManager` at all; instead
  `RTSPOverWebSocket.ts` gained the `temperatureDetection` property (mirroring `android`'s own
  shape) plus the "Temperature" context-menu group, and `OnvifOverlay` gained a second overlay
  surface for the two dots (see that repo's `docs/player/10-onvif-metadata-overlay.md`/`MEMORY.md`).
  `src/shared/window.ts` untouched, per this session's scope constraint.
- **FR-8.9 (v2.58)**: Temperature Difference row capability + rule-catalog wiring, requested directly
  by the user, `src/shared-v2/`-only. Same "this app only feeds capability/data in, the actual UI
  lives in `@melchi45/rtsp-over-websocket`" shape as FR-8.8 — the "Difference" row, its Show/Hide
  toggle, and the fixed-position rule banner all live in `<rtsp-over-websocket>` (that repo's own
  `docs/player/10-onvif-metadata-overlay.md` REQ-PLY-122/123). `device.ts` reads `attributes.cgi`'s
  per-channel `Eventsource/Support/TemperatureDifference` flag (confirmed live to be the same
  `Eventsource/Support` group/category as `BoxTemperatureDetection`, differing only in attribute
  name — `detectTemperatureDetectionSupport()`'s own detection logic was refactored into a shared
  `detectEventsourceSupportFlag(attributes, attributeName, channelIndex)` so
  `detectTemperatureDifferenceSupport()` reuses it rather than duplicating the XML/JSON dual-shape
  handling) and sets `player.temperatureDifference`. Unlike Coordinate, Difference also needs a rule
  catalog before any live event is meaningful — `ThresholdTemperature` isn't carried on the ONVIF
  event itself, only `RuleName`+`State` are (see the companion repo's own `MEMORY.md` for why:
  a spec ambiguity between this feature's `RuleName` identifier space and Box Temperature Detection's
  own ROI `AreaName` space, resolved once the user fetched the actual `eventsources.cgi?
  msubmenu=temperaturedifference` endpoint and it returned an independent `Rule` list, confirmed
  0-based `Channel=<N>`, same index as `BoxTemperatureDetection`'s own). `initSunapiManager()` fires
  `state.getSunapiManager().getTemperatureDifferenceRules(channelIndex)` as a background fetch (not
  chained into the rest of the promise sequence, same "fire and forget" shape as
  `fetchDeviceLanguage()`) once the capability is detected, setting the resolved array onto the
  player's new `temperatureDifferenceRules` property on success. Companion
  `@melchi45/rtsp-over-websocket` change: `SunapiManager` gained `getTemperatureDifferenceRules()`
  and `TemperatureDifferenceRule`; `RTSPOverWebSocket.ts` gained the `temperatureDifference`/
  `temperatureDifferenceRules` properties, the "Difference" row, and `OnvifOverlay` gained a third
  overlay surface (a fixed banner, not coordinate-mapped) pooling one badge per currently-active rule
  (see that repo's `docs/player/10-onvif-metadata-overlay.md`/`MEMORY.md`). `src/shared/window.ts`
  untouched, per this session's scope constraint.
- **FR-8.10 (v2.59)**: Early Fire Detection group capability wiring, requested directly by the user,
  `src/shared-v2/`-only. Same "this app only feeds capability/data in, the actual UI lives in
  `@melchi45/rtsp-over-websocket`" shape as FR-8.8/8.9, but with a real difference in *when* the rule
  catalog is fetched: unlike Coordinate/Difference (fetched once the capability is detected,
  regardless of whether the row's own toggle is ever turned on), Early Fire Detection's rule catalog
  and 1-second `action=check` poll only start once the player's own "Early Fire Detection" Show/Hide
  toggle is actually switched on — turning it off stops the poll. `device.ts` reads `attributes.cgi`'s
  per-channel `Eventsource/Support/EarlyFireDetection` flag (same `Eventsource/Support` group/category
  as `BoxTemperatureDetection`/`TemperatureDifference`, via the same shared
  `detectEventsourceSupportFlag()` helper) and sets `player.earlyFireDetection`. New
  `earlyFireDetection.ts` module (wired from `playerEvents.ts`'s `setupPlayerEvents()`, same
  attach-once-per-element pattern as `sipCall.ts`'s own `setupSipCall()`) listens for the player's
  `earlyfiredetectionshow` event (`{channel, visible}`, dispatched by the context-menu toggle itself)
  — on `visible: true`, calls `state.getSunapiManager()`'s new `getEarlyFireDetectionConfig(channel)`/
  `getEarlyFireDetectionOptions(channel)` (both requested without a `Channel=` query param, per the
  exact `eventsources.cgi` URLs the user gave, so the connected channel's entry is picked out of the
  full response array client-side), sets the resolved rule list onto `player.earlyFireDetectionRules`,
  then starts `state.getSunapiManager().startEarlyFireDetectionPolling(channel)`; on `visible: false`,
  stops it. A second, persistent listener on `state.getSunapiManager()`'s own
  `earlyfiredetectionreading` event (dispatched once per second while polling) forwards each tick's
  per-rule `Avg`/`Min`/`MaxTemperature` readings into `player.earlyFireDetectionReadings`. Companion
  `@melchi45/rtsp-over-websocket` change: `SunapiManager` gained `getEarlyFireDetectionConfig()`/
  `getEarlyFireDetectionOptions()`/`startEarlyFireDetectionPolling()`/`stopEarlyFireDetectionPolling()`
  (the poll itself is self-contained inside `SunapiManager`, same architecture as its existing SIP-call
  poll — just invoked on this app's own page-owned instance rather than the player element's internal
  one, since that's where the fetch already happens); `RTSPOverWebSocket.ts` gained the
  `earlyFireDetection`/`earlyFireDetectionRules`/`earlyFireDetectionReadings` properties and replaced
  the flat "ONVIF Event" toggle with an "Onvif Event" group ("Smoke" — the same box overlay, filtered
  to Smoke-classified objects only — and "Early Fire Detection" Show/Hide) for a capable channel only,
  keeping the original flat toggle unchanged for every other channel; `OnvifOverlay` gained a fourth
  overlay surface drawing one bounding-rectangle box + `RuleName`/temperature label per configured rule
  (see that repo's `docs/player/10-onvif-metadata-overlay.md` REQ-PLY-121/124 and `MEMORY.md`).
  `src/shared/window.ts` untouched, per this session's scope constraint.
- **FR-8.11 (v2.61)**: Box Temperature Detection ROI overlay + "Onvif Event" consolidation capability
  wiring, requested directly by the user with a real device capture as proof, `src/shared-v2/`-only.
  Same "this app only feeds capability/data in, the actual UI lives in `@melchi45/rtsp-over-websocket`"
  shape as FR-8.8-8.10, but with a genuinely new kind of gate: unlike FR-8.8/8.9/8.10 (each gated on a
  plain `attributes.cgi` capability flag), the new "Temperature" row is *also* gated on a **live**
  `Enable` flag that isn't in `attributes.cgi` at all — it only exists in
  `eventsources.cgi?msubmenu=boxtemperaturedetection&action=view&Channel=<N>`'s own runtime response,
  so reading it requires an actual SUNAPI fetch, not a synchronous `attributes.cgi` field read like
  every other capability flag here. `device.ts` (inside the same `if (player.temperatureDetection)`
  block FR-8.8 already gates the Coordinate row on) calls the new
  `state.getSunapiManager().getBoxTemperatureDetectionConfig(connectedChannelIndex)` and sets
  `player.temperatureRoiEnable`/`player.temperatureRois` from its `enable`/`rois` fields — eager,
  fire-and-forget, same shape as FR-8.9's Temperature Difference rule-catalog fetch (not FR-8.10's
  deferred-until-toggled-on shape). This `Enable` flag, once set, gates all three Temperature-related
  rows jointly (Coordinate/Difference/the new Temperature row) *in addition to* each row's own existing
  `attributes.cgi` flag — an AND across two independently-sourced flags, not a replacement, per explicit
  user answer. Companion `@melchi45/rtsp-over-websocket` change: `SunapiManager` gained
  `getBoxTemperatureDetectionConfig()` (`BoxTemperatureDetectionRoi`/`BoxTemperatureDetectionConfig`
  types) and a new ONVIF Event parser, `parseOnvifTemperatureAlarmEvents()`
  (`tns1:RuleEngine/Radiometry/TemperatureAlarm`); `RTSPOverWebSocket.ts` gained the
  `temperatureRoiEnable`/`temperatureRois` properties, a sixth `OnvifOverlay` surface drawing each ROI
  as a box colored red/green/neutral-gray by the latest live alarm state for that `AreaName`, and (a
  pure `@melchi45/rtsp-over-websocket`-side restructure, no `device.ts` change) folded the pre-existing
  "Coordinate"/"Difference" rows and the new "Temperature" row out of their own standalone "Temperature"
  submenu-trigger group into "Onvif Event" as flat sibling rows (see that repo's
  `docs/player/10-onvif-metadata-overlay.md` REQ-PLY-134/135 and `MEMORY.md`). `src/shared/window.ts`
  untouched, per this session's scope constraint.
- **FR-8.12 (v2.62)**: "Motion Detection" row capability + ROI-catalog wiring, requested directly by
  the user with real `attributes.cgi`/`eventsources.cgi` captures as proof, `src/shared-v2/`-only.
  Same "this app only feeds capability/data in, the actual UI lives in `@melchi45/rtsp-over-websocket`"
  shape as FR-8.8-8.11, revising the "Motion Detection" row's own original design (REQ-PLY-131, shipped
  earlier the same day with no capability gate at all — every channel showed it unconditionally): the
  row is now gated on `attributes.cgi`'s per-channel `Eventsource/Support/VA.MotionDetection` (same
  `Eventsource/Support` group/category shape as FR-8.8-8.10, confirmed live by the exact attribute the
  user gave, and independently cross-checked against the player library's own, otherwise-unwired
  `AttributeService.ts`, which already looks up the identical `'Eventsource/Support/VA.MotionDetection'`
  path). `device.ts` sets `player.motionDetection` from `detectMotionDetectionSupport()` (a new sibling
  of `detectEarlyFireDetectionSupport()`, reusing the same shared `detectEventsourceSupportFlag()`
  helper) and, when true, eagerly fetches the new `state.getSunapiManager().getMotionDetectionConfig(connectedChannelIndex)`
  (`eventsources.cgi?msubmenu=videoanalysis2&action=view&Channel=<N>`, filtered to the response entry
  whose `DetectionType` is `"MotionDetection"`) and sets `player.motionDetectionRois` from its `rois`
  field — same eager, fire-and-forget shape as FR-8.9's Temperature Difference rule-catalog fetch, not
  FR-8.11's live-`Enable`-flag gate (this endpoint's response carries no equivalent flag, so
  `attributes.cgi`'s capability flag is this row's only gate). Companion
  `@melchi45/rtsp-over-websocket` change: `SunapiManager` gained `getMotionDetectionConfig()`
  (`MotionDetectionRoi`/`MotionDetectionConfig` types); `RTSPOverWebSocket.ts` gained the
  `motionDetection`/`motionDetectionRois` properties; `OnvifOverlay` now draws each configured ROI as a
  static neutral-gray box (labeled `"ROI N"`) that blinks only when its `roiIndex` matches a currently
  active window (`roiIndex === windowIndex + 1`, confirmed by explicit user answer), replacing
  REQ-PLY-131's original design of blinking a single border around the whole video whenever any window
  was active (see that repo's `docs/player/10-onvif-metadata-overlay.md` REQ-PLY-136 and `MEMORY.md`).
  `src/shared/window.ts` untouched, per this session's scope constraint.
- **FR-8.13 (v2.63)**: Motion Detection ROI shape-type wiring, requested directly by the user with the
  exact `attributes.cgi` attribute given, as a same-day follow-up once `@melchi45/rtsp-over-websocket`'s
  own REQ-PLY-137 (exact-polygon ROI rendering) had already shipped. Genuinely new here: unlike every
  prior FR-8.x capability flag (all per-channel, `Eventsource/Support/Channel[N]/<Flag>`), `ROIType` is
  **device-wide** — confirmed via the player library's own `AttributeService.ts`
  (`Eventsource/Support/ROIType`, read with `parseAttributeSection`, not the per-channel
  `parseAttributeSectionByChannel` every other flag here uses) — so the new `detectRoiType()` doesn't
  take a `channelIndex` parameter at all, unlike `detectMotionDetectionSupport()`/its FR-8.x siblings.
  `device.ts` sets `player.motionDetectionRoiType` to `'Polygon'` only when that attribute's value is
  exactly `"Polygon"`; anything else (including the attribute being absent, e.g. an older device) sets
  `'Rectangle'` — per explicit user answer, a Rectangle-type ROI's `Coordinates` is exactly two points
  (`[topLeft, bottomRight]`), not an arbitrary polygon. Set unconditionally (not gated on
  `player.motionDetection`), since the ROI shape convention itself isn't tied to whether Motion
  Detection happens to be supported. The actual Rectangle-vs-Polygon rendering branch (clearing
  `clip-path` entirely for Rectangle, since a 2-point `clip-path: polygon(...)` is invalid CSS) lives
  entirely in `@melchi45/rtsp-over-websocket` (REQ-PLY-138) — this repo's `device.ts` change is
  untouched by any of that rendering detail. Verified: `npm run build:player` (rtsp-over-websocket,
  `tsc -b` + `vitest run` clean) → `npm run build:no-shared-v2` → `npm run build:shared-v2` (all clean;
  the native-host lock that blocked FR-8.12's own verification had cleared by this session), `grep`
  confirmed `motionDetectionRoiType`/`ROIType` present in both `dist/` targets' vendored
  `external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js`. `src/shared/window.ts` untouched, per
  this session's scope constraint. See `@melchi45/rtsp-over-websocket`'s own `docs/DESIGN.md` §2.7/
  `docs/SRS.md` REQ-PLY-138/`MEMORY.md`, and this repo's own `MEMORY.md`.
- **FR-8.14 (v2.71)**: Motion Detection re-show wiring, requested directly by the user. Same "this repo
  only feeds data in, reacting to the player's own DOM event" shape as `earlyFireDetection.ts`'s own
  `'earlyfiredetectionshow'` listener — new `motionDetection.ts` listens for the player's new
  `'motiondetectionshow'` event (`{channel, visible}`) and, on every `visible: true` (not just the
  first), calls `state.getSunapiManager().getMotionDetectionConfig(channelIndex)` and sets
  `player.motionDetectionRois` — layered on top of, not replacing, FR-8.12's existing eager
  connect-time fetch (`device.ts`'s own `if (player.motionDetection) { ... }` block, unchanged).
  Genuinely simpler than `earlyFireDetection.ts`: no poll to start/stop on Hide (this endpoint has none),
  so `onMotionDetectionShow()` just returns early on `visible: false` rather than needing an
  `if (!detail.visible) { stopPolling(); return; }` branch. Wired from `playerEvents.ts`'s
  `setupPlayerEvents()` (`setupMotionDetection(element)`, right alongside `setupEarlyFireDetection(element)`),
  same one-listener-per-element shape. The actual event dispatch (the switch's `onChange` now firing
  unconditionally, on both On and Off) lives entirely in `@melchi45/rtsp-over-websocket` (REQ-PLY-144)
  — this repo's own change is the new module plus its one wiring line. Verified: `npm run build:player`
  (rtsp-over-websocket, `tsc -b` clean) → `npm run build:no-shared-v2` → `npm run build:shared-v2` (all
  clean), `grep` confirmed `motiondetectionshow` present in both `dist/` targets' vendored
  `external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js`. `src/shared/window.ts` untouched, per
  this session's scope constraint. See `@melchi45/rtsp-over-websocket`'s own `docs/DESIGN.md` §2.7/
  `docs/SRS.md` REQ-PLY-144/`MEMORY.md`, and this repo's own `MEMORY.md`.
- **FR-8.15 (v2.78)**: SIP call status over the SUNAPI WebSocket DataStream, requested directly by the
  user — `src/shared-v2/modules/sipCallStatusChannel.ts` (DOM-free core, unit-tested) +
  `sipCallStatusSocket.ts` (page glue). Replaces FR-8.7's 0.5s
  `network.cgi?msubmenu=sipcall&action=check` polling on firmware that has the push channel
  (hanwhavision/wisenet_product PR #939, `get_sip_call_status`); the polling stays as the fallback.
  0. **SIP-capable models only (v2.79, requested directly by the user)**: SIP call state is checked —
     by polling *or* by the WebSocket — only when the connected model's `attributes.cgi` reports
     `Network/Support/SIP` = True (`SunapiManager.detectSipSupport()` → `supportSIP`). A non-SIP model
     gets no `action=check` request and no `/ws/datastream` connection at all, and keeps the Talk icon
     (TC-62). The channel re-reads this flag when the `start` answer arrives (a reconnect to a non-SIP
     model in between → it does not stop polling) and before restarting polling after a drop.
  1. **When**: `initSunapiManager()` calls `startSipCallStatusSocket()` right after
     `detectSipSupport(attributes)`/`applySipSupport()`, only when `supportSIP` is true, only when
     `IS_EXTENSION` (see 3), and only when `SunapiManager`'s runtime `stopSipCallPolling()`/
     `startSipCallPolling()` exist (TypeScript-private in the package; feature-detected — absent, the
     socket is never opened and polling simply stays on).
  2. **Protocol**: `ws://` or `wss://` (from `#http_radio`/`#https_radio`) `<host>[:<port>]/ws/datastream`,
     Digest auth on the upgrade request with `#username`/`#password`, JSON-RPC 2.0 text frames:
     `{"method":"get_sip_call_status","params":{"req_type":"start"},"id":1}` → `result.subscription_id`
     → a push `{"method":"get_sip_call_status","params":{"subscription_id","data":{CallState,
     TestCallState,CallStateCode}}}` immediately and then every 1s. Each push is de-duplicated to
     changes only (same contract as the poll's `sipstatechange`) and fed to the same
     `renderSipCallState()` via `sipCall.ts`'s new `applySipStatusFromSocket()`.
  3. **Transport — native messaging host only**: a browser `WebSocket` cannot answer the endpoint's
     `401` Digest challenge (verified on Edge Canary 161: URL userinfo, a prior XHR digest and
     `chrome.webRequest.onAuthRequired` all fail), so the socket is opened through
     `nativeWebSocketTransport.ts`'s new `createNativeWebSocket(url, {username, password})`, whose
     `wsOpen` now carries optional credentials (the host retries the upgrade once with an
     `Authorization: Digest` header) and whose string sends go out as text frames (`wsSend`'s new
     `binary: false`). Independent of the "Bypass Untrusted Certificate" checkbox. The nodejs example
     target has no native host and keeps polling unchanged.
  4. **Polling handover**: polling is stopped only once `subscription_id` is received. Any failure
     before that — no native host, 401, older firmware without `/ws/datastream` or the method
     (`-32601`), no start response within 5s — leaves polling running untouched. A failure after it
     (socket error/close, native host exiting) restarts polling (`startSipCallPolling()`, only while
     `supportSIP` is still true).
  5. **Teardown**: `resetSipCall()` (every SUNAPI Off / reconnect / device-change / init-failure path)
     calls `stopSipCallStatusSocket()` first — sends `req_type: "stop"` with the `subscription_id` if
     subscribed, then closes; it does not restart polling (the reset itself turns SIP off for that
     connection).
  The firmware version string can't gate this up front (both lab units report `99.99.99_20230305`),
  hence try-then-fall-back. Call control (StartVMS/StopVMS via `network.cgi?msubmenu=sipcall&action=
  control`) is unchanged — the DataStream method is status-only.

## FR-9: Backup

- **FR-9.1**: `#backup_checkbox`: validates `#backup_filename` isn't blank (unless in Playback mode,
  which alerts and force-unchecks otherwise); in Playback mode also enables `#speed` and sets player
  `.playType = BACKUP`; checked → sets `.filename` and calls `.backup(true)`; unchecked → `.backup(false)`.
- **FR-9.2**: `#backup_filename` is read by FR-9.1/FR-6.2; has no listener of its own.

## FR-10: Instant playback

- **FR-10.1**: `#instantplayback_checkbox` sets player `.playType` to `INSTANTPLAYBACK`/`LIVE`.

## FR-11: Screen

- **FR-11.1**: `#fullscreen`'s `click` (not `change`) unconditionally flips player `.fullscreen`
  (does not read the checkbox's own `.checked`). The player's own `changefullscreen` event calls the
  identical toggle function again — see § Known dead controls / behavioral note for the resulting
  double-toggle risk this preserves as-is. **`src/shared-v2/` (v3.03, DEVIATION):** `changefullscreen`
  no longer calls the toggle; `onPlayerFullscreenChange()` only sets `#fullscreen.checked` from the
  event (selected player only), so the checkbox shows the real state whichever way fullscreen was
  entered or left. The click still flips `.fullscreen`. Required by rtsp-over-websocket REQ-PLY-149,
  where `.fullscreen` is the real state and its setter enters/leaves: the echo would exit fullscreen
  right after entering it. With 1.1.19 (flag-backed `.fullscreen`) it only fixes `.fullscreen` reading
  `false` while fullscreen.

## FR-12: Debug/Discovery/RTSP/ONVIF disclosure panels

- **FR-12.1**: The four panels
  (`#debug_disclosure`/`#discovery_disclosure`/`#rtsp_disclosure`/`#onvif_disclosure`) — full
  existing spec: `docs/disclosure-component/`. Not re-specified here.
- **FR-12.2**: `#use_debug` (default checked) gates whether `changedebug()`/the player's `error`
  handler append to `#debug`; `#clear_debug` clears it; `#debug`'s own `input` listener truncates to
  `maxlength` client-side (typed input only — see FR-12.7 for the bound that actually applies to
  appended log lines).
- **FR-12.3**: `changedebug(data)` is the single choke point most handlers funnel through: appends
  `data + "\r\n"` (gated by FR-12.2, bounded per FR-12.7) and scrolls to bottom.
- **FR-12.4**: The player's `rtsp` event appends `"RTSP: " + message` to `#rtsp` (bounded per
  FR-12.7) and scrolls to bottom.
- **FR-12.5**: `#onvif_disclosure` ("ONVIF Information") is structurally identical to
  `#debug_disclosure` — `#use_onvif` (default checked) gates `changeonvif()`; `#clear_onvif` clears
  `#onvif_info`; `#onvif_info`'s own `input` listener truncates to `maxlength` client-side.
  `changeonvif(data)` mirrors `changedebug()`: appends `data + "\r\n"` (gated by `#use_onvif`) and
  scrolls to bottom. The player's `meta` event (`onmeta()` in `videoControl.ts`) reads
  `evt.detail.xml` (the raw ONVIF metadata XML string — `evt.detail.json` is always `undefined` on
  this page, since no consumer here loads the optional `fast-xml-parser`/`window.parser` script
  `@melchi45/rtsp-over-websocket`'s `onRTSPOverWebSocketMeta()` needs to populate it) and calls
  `changeonvif('onmeta: ' + xml)`, falling back to `fastJsonStringfy(evt.detail.json)` only if
  `evt.detail.xml` is itself not a string. `#onvif_info` sizing (`width: 100%`, `height`/
  `min-height: 90px`) is added to `css/window.css`'s shared `#debug, #result, #rtsp` log-panel rule
  (now includes `#onvif_info`) rather than left at the raw `<textarea rows="50" cols="100">`
  attributes, matching the other three panels. This is all `src/shared-v2/`-only; see DESIGN.md's
  "Deviations from legacy behavior".
- **FR-12.6**: A "Beautify" On/Off switch (`#onvif_beautify_toggle`, `mountSwitch()` `segmented`
  variant wrapping `#onvif_beautify`, default checked/On) sits at the top of `#onvif_disclosure`'s
  content area, above `#onvif_info`. When on, `onmeta()` pretty-prints `evt.detail.xml` via
  `helpers.ts`'s `beautifyXml()` (a lightweight regex-based indenter — no XML parser/DOM
  round-trip) before appending; when off, the raw as-received XML string is appended unmodified.
  Toggling only affects lines appended *after* the change — already-appended lines are not
  reformatted retroactively. `src/shared-v2/`-only; see DESIGN.md's "Deviations from legacy
  behavior".
- **FR-12.7** (`src/shared-v2/`-only, DEVIATION): **every log panel is bounded.** All four append
  paths — `changedebug()`, `changertsp()`, `changeonvif()`, and `onError()`'s own `#debug` append —
  go through one helper, `helpers.ts`'s `appendLogPanelLine(el, data)`, which appends the line and
  then drops the oldest whole lines from the front until the textarea is back at or under its
  configured ceiling (default 100,000 characters; see `docs/textarea-search-component/` FR-33 for
  the Settings Dashboard controls and FR-25 for the higher ceiling used while a panel is paused).
  A single line longer than the ceiling keeps only its own tail. The markup's `maxlength="5000"`
  and the `input` listeners (FR-12.2/FR-12.5) are unchanged but only ever bounded *typed* input —
  neither applies to programmatic value changes, which is how every log line arrives — so before
  this the panels grew without limit for the life of the page. `src/shared/`'s original has the
  same unbounded growth (same markup, same `el.value = el.value + ...` pattern) and is deliberately
  not reproduced here; see DESIGN.md's "Deviations from legacy behavior" for the reported symptom
  (a ~9GB browser footprint over a long Live session) and why `#onvif_info` is the dominant feed.
  **Neither appending nor trimming reads the element's value back** — both are in-place
  `setRangeText()` splices against the helper's own character accounting
  (`docs/textarea-search-component/` FR-31), since rebuilding `value` per appended line was itself a
  major memory-churn source at ONVIF frame rates. `#result` is bounded too, but through a different
  hook (FR-34 there): `socket.ts` writes it directly, so `debugPanels.ts` trims it on the `discover`
  event instead.
- **FR-12.8** (`src/shared-v2/`-only, DEVIATION): **each of the four panels gets a sticky-scroll +
  search bar**, `src/component/textarea-search/`'s `mountTextareaSearch()` — see
  `docs/textarea-search-component/` for the component's own full MRD/PRD/SRS/DESIGN/TC. In brief:
  `changedebug()`/`changertsp()`/`changeonvif()`'s own `scrollbottom()`/`scrollbottomrtsp()`/
  `scrollbottomonvif()` calls (FR-12.3/12.4/12.5) are gated on the new
  `shouldAutoScrollToBottom(targetId)`, which is false once the user has scrolled that panel away
  from its bottom (resuming once scrolled back within 4px of it) or while that panel's search query
  is non-empty. `#result` (Discovery) gets the same search bar for consistency but has no
  `scrollbottom()`-equivalent to gate — it was never force-scrolled in the original either.
  `src/shared/window.ts`'s three `scrollbottom*()` functions are unchanged and still unconditional.

- **FR-12.8** (`src/shared-v2/`-only, v2.77): appending a line to `#debug`/`#rtsp`/`#onvif_info` MUST
  NOT synchronously read layout geometry. `appendLogPanelLine()` reads `scrollTop` only while the panel
  is paused (the one case that restores it); `scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()`
  coalesce the scroll-to-bottom into at most one per panel per animation frame
  (`requestAnimationFrame`), skipped entirely while that panel's `<details>` is closed — a closed
  disclosure's content is still laid out on demand when script reads its geometry. Opening a panel
  (`toggle`, wired in `debugPanels.ts`) scrolls it to the bottom once. Because the deferred scroll
  means content-driven `scroll` events can land off-bottom, this depends on
  `docs/textarea-search-component/` FR-1 v1.9 (pausing requires recent user input).

- **FR-12.9** (`src/shared-v2/`-only, v2.86): **ONVIF event popups.** Every player `meta` event's
  `detail.xml` is also handed to `onvifEventToast.ts`'s `handleOnvifMetaForToast()`, before and
  independently of FR-12.5's panel logging (the panel's `#use_onvif` does not gate it). Requested
  directly by the user.
  - Only `tt:Event/wsnt:NotificationMessage` is read; a payload without the text
    `NotificationMessage` (e.g. per-frame `tt:VideoAnalytics`) is skipped before any parsing. XML that
    fails to parse is ignored, never thrown. Elements are matched by local name, not prefix; an
    undeclared namespace prefix is tolerated.
  - A notification pops a toast only when: it is not `PropertyOperation="Initialized"`; it is not
    `Deleted`; its on/off item (`State`, `IsMotion`, `Motion`, `LogicalState`, `Level`,
    `AlarmActive`, ... — `true`/`1`/`active`/`on` = on) is on and was not already on for the same
    key (player id + topic + `tt:Source` items + `tt:Key` items), or it has no on/off item at all
    (a pulse event). An off message without `tt:Key` clears every key under that topic + Source.
    The same key pops at most once per 5 s.
  - The toast shows a label derived from the topic (Motion, Relay, Digital Input, Tampering,
    Fire / Smoke, Temperature, ...; otherwise the last topic segment split into words), the
    `tt:Source`/`tt:Key` items, the topic path, and `UtcTime` in local time. Alarm-type topics use
    the `alarm` tone, detection topics `warn`, everything else `info`.
  - Settings (⚙️, `docs/settings-dashboard-component/`): on/off (default on), duration 1–30 s
    (default 4), and a comma-separated topic filter (default empty = all). Read on every popup.
  - At most 3 toasts are visible (newest on top, oldest dismissed), positioned over the selected player
    element's (the video's) top-right corner, not inside `#video-panel`. Hover pauses auto-dismiss; × dismisses; clicking the toast
    opens `#onvif_disclosure` and scrolls it into view. All camera-supplied text is set as text,
    never as markup.
- **FR-12.10** (`src/shared-v2/`-only, v2.88): **Discovery and RTSP panel controls.** Requested
  directly by the user.
  - `#discovery_disclosure`'s `<summary>` holds `#use_discovery` ("Use", default checked) and
    `#clear_discovery` ("Clear"); its content starts with a Beautify On/Off switch
    (`#discovery_beautify_toggle`, `mountSwitch()` `segmented`, wrapping `#discovery_beautify`,
    default **Off**, so the panel keeps its one-line-per-device output unless asked).
    `#rtsp_disclosure`'s `<summary>` holds `#clear_rtsp` ("Clear"). Clicking any of them does not
    toggle its tab (`mountDisclosure()`'s `headerCheckboxId`/`headerButtonId`).
  - Every `#result` line goes through `helpers.ts`'s `appendDiscoveryLogText()` →
    `appendLogPanelLine()` (FR-12.7's ceiling, the log archive, FR-12.8's sticky-scroll and search
    sync): `socket.ts`'s `logStatus()` status lines and `displayResult()` device lines in the page
    (nodejs target, extension manual mode), as well as FR-2.7's extension runtime-message lines and
    FR-1.6's static-demo lines. `#use_discovery` off drops them all; it never stops the `discover`
    event, so the discovery table keeps filling.
  - With Beautify on, a device line is `JSON.stringify(result, null, 2)` (indented, multi-line);
    off, `JSON.stringify(result)` as before. Like FR-12.6, a toggle only affects later lines.
  - `#clear_discovery`/`#clear_rtsp` empty `#result`/`#rtsp`; later appends continue normally.
  - `socket.ts` itself is unchanged (still shared with `src/shared/`): `debugPanels.ts` replaces the
    page's `socket.logStatus` and wraps `socket.displayResult` (see DESIGN.md).

- **FR-12.11** (`src/shared-v2/`-only, extension only, v3.10): **Local WebSocket discovery server
  settings.** `modules/localDiscoveryServerSettings.ts` appends `#settings_local_discovery_server` to
  `#settings_form` (after `mountSettingsForm()`) only when `IS_EXTENSION`; the nodejs page never shows
  it. It edits `chrome.storage.local['localDiscoveryServer']` and shows
  `chrome.storage.session['localDiscoveryServerStatus']`, both owned by `background.ts`, which drives
  the server inside the native host. Controls, defaults and status values are specified in
  `docs/local-ws-discovery-server/SRS.md` FR-3/FR-4 -- this FR only fixes where the section lives.
- **FR-12.15** (v3.46, extension only): **Check results for AI apps** (`#settings_share_checks_enabled`, off by default, `chrome.storage.local`
  `shareDeviceChecks`). On, the devices that **Check devices** (FR-2.15) reads go to the native host after each check: name, IP and MAC address,
  time, model, firmware, serial number, storage, recording setup and clock. Never the account or the snapshot. Its MCP server gives them to AI
  apps (`docs/mcp-server.md`). Turning it off deletes them; when that fails, the section says so.
- **FR-12.17** (v3.77, extension only, and not when a store installed it): **New version.** At most once a day, 5 seconds after the window opened or while it is open, the page asks `api.github.com` for the latest release, without cookies or a referrer.
  A newer one shows `#update_button` in the header; its dialog has both versions, the steps, **Download** (the Windows zip on Windows), **What is new** and **Skip this version**. Without an answer it tries again after an hour and says nothing. Drafts, beta versions, releases
  without a file and links outside this repository are not offered. ⚙️ Settings → **Updates** switches it off (on by default), has **Check now** and tells the own version. Nothing is installed. A build from source has the version of `package.json` too (`scripts/build.js`), or it would always look old. Kept in `localStorage` `wisenet-update-check`.
- **FR-12.18** (v3.94, extension only): **Messages to another program** (`#settings_webhook`, off by default, `chrome.storage.local` `webhook`), for example Home Assistant, Node-RED or n8n. The native host POSTs JSON to one address,
  while the browser runs and automatic discovery is on, also without this window: **cameras that are added, disappear or change** (as FR-12.14) and **events of the cameras chosen for the [event alerts](../event-alerts/SRS.md)**, each of the two can be left out.
  Neither needs the desktop notifications to be on. **Also motion detection** counts here too; the limit of one a minute does not, as a switch needs every begin. Formats: [`src/nodejs/README.md`](../../src/nodejs/README.md#webhook-devices-added-and-gone).
  - The address is `http://` or `https://` without a user name or password; another one is not saved and the section says so. **Send a test** sends `{"type":"test"}` at once, and the line below tells whether the last message arrived, or the answer or error.
  - In order, one at a time; tried again after 1, 5 and 30 seconds; no redirects. Up to 1000 wait in memory. Another address or switching it off drops them.
  - The messages hold names, addresses and events, never a password or a picture. The address is kept as it is, with a token that it may have; it is not in any log. An HTTPS receiver needs a certificate that Node.js trusts.
  - Not sent: results of the video analysis, and outages.
- **FR-12.16** (v3.48, extension only): **Snapshots for AI apps** (`#settings_share_snapshots_enabled`, off by default, `chrome.storage.local`
  `shareDeviceSnapshots`), independent of FR-12.15. On, **Check devices** shows **For AI apps** (`#device_check_snapshot_ai`) beside Snapshot,
  usable only with Snapshot ticked and never ticked when the dialog opens. Only the pictures of a check with both ticked go to the native
  host: the small picture of the installation report, name, IP and MAC address, time. They are kept for 24 hours, one per device. Turning it
  off deletes them; when that or the keeping fails, the section or the dialog says so.
- **FR-12.14** (v3.45, extension only): **Notify when a camera is added, disappears or changes** (`#settings_notify_changes_enabled`, off by default,
  `chrome.storage.local` `notifyDeviceChanges`). While the browser runs and automatic discovery is on, the native host searches once a minute and
  compares by MAC address, with the rules and the kept list of `docs/mcp-server.md` ("Changes of the cameras") but a file of its own,
  `last-devices-extension.json`. `background.ts` puts the changes of one search into one notification: four lines, then how many more. A click opens
  this window. The text is in the browser's language (`_locales/`).
- **FR-12.12** (`src/shared-v2/`-only, extension only, v3.14): **Open the window when the browser
  starts.** `modules/startupWindowSettings.ts` appends `#settings_startup_window` ("Browser startup")
  to `#settings_form`, before FR-12.11's section, only when `IS_EXTENSION`; the nodejs page never
  shows it.
  1. Two checkboxes: "Open this window when the browser starts" (`#settings_startup_window_enabled`,
     default off) and "Start minimized" (`#settings_startup_window_minimized`, default off, disabled
     while the first is off). They are stored together as
     `chrome.storage.local['openWindowOnStartup'] = {enabled, minimized}`; anything else stored reads
     as both off. The section follows `chrome.storage.onChanged`, so open windows stay in step.
  2. "When the browser starts" is the first run of `background.ts` in a browser session (a
     `chrome.storage.session` flag, cleared when the browser closes): later service-worker wake-ups
     and a reload/update of the extension (`onInstalled` reason `update`) open nothing. With `enabled`
     it opens the same 1024×768 popup window as the toolbar icon (`openAppWindow()`), minimized right
     after creation when `minimized` is set. If that window is already open, it is focused, or left as
     it is when `minimized` is set; no second window opens.
  3. Automatic discovery at startup is unchanged and independent of this setting.

- **FR-12.13** (`src/shared-v2/`-only, v3.19): **Event history.** `#event_history_button` in the ONVIF
  Information panel opens a dialog listing the events FR-12.9 detects (same edge rules and cooldown),
  newest first, with time, device, event and source.
  - It records every such event even when popups are off or filtered out: those settings affect
    popups only.
  - Search covers all columns and the topic. **Export CSV** saves the matching events (UTC, local time,
    device, event, source, topic; same cell rules as FR-2.11). **Clear** empties the list.
  - In memory only: at most 5,000 events, gone when the page closes. 300 rows are drawn at once. Events
    are received only from cameras playing in this page (background reception is ROADMAP F12).

## FR-13: Modals

- **FR-13.1**: `initModal()` binds every `.close-popup` element's `click` to hide **both**
  `#myModal` and `#myCapture` (one shared handler, not modal-specific). `window.popup(message)`
  shows `#myModal` with the given message; `window.capture()` shows `#myCapture` (content populated
  by FR-6.2's `capture` event). No click-outside or Escape-key handling.
- **FR-13.2** (v3.01, DEVIATION, `src/shared-v2/` only): `#myCapture`'s box shrinks to its image, and
  the image is scaled down to fit, keeping its aspect ratio: at most 92vw wide and 88vh minus the
  close-button row tall. The close button sits on its own row above the image, inside the box. The
  legacy page shows the image at its intrinsic size, wider than the 480 px box.

## FR-14: Player custom-element event wiring

- **FR-14.1**: Every event in FR-6/FR-7/FR-8/FR-11/FR-12/FR-13 above that's described as "the
  player's own event" is registered once per `<rtsp-over-websocket>` element found by
  `document.querySelectorAll("rtsp-over-websocket")` at setup — window.html has exactly one today,
  but the mechanism supports more (matches `docs/control-panel-data-binding.md` §2's Player List
  note).
- **FR-14.2**: At the same setup point, each element also gets non-listener defaults applied
  directly: `.loading = true`, `.framedrop = false`, `.GMT = null`, `.type = 'video'`.
  `src/shared-v2/` sets `.loading = false` instead (v2.90, FR-6.15): the package loader outlived
  playback, and the page draws its own stall overlay.

## FR-15: Module state & helpers (behavioral contracts, not UI controls)

- **FR-15.1**: `getSelectedPlayer()` resolves `document.getElementById(selected_player_id)`.
  `on_player_select()` (FR-3.1) is called both on `#player_list`'s `change` event **and once,
  unconditionally, at setup** (after `#player_list`'s options already exist, since the two
  `DOMContentLoaded` listeners involved fire in registration order) — so `selected_player_id` is
  seeded from the first `<rtsp-over-websocket>` element's id immediately, and `getSelectedPlayer()`
  is not actually `null` after load given window.html always ships with at least one such element.
  The `!== null` guards several call sites still carry remain correct defensive code for a
  (currently unreached) zero-player page, not dead code — see
  [`docs/control-panel-data-binding.md`](../control-panel-data-binding.md) §2, corrected to match.
- **FR-15.2**: `getSunapiManager()` is a single lazily-constructed instance shared across whichever
  player is selected — not per-player.
- **FR-15.3**: `dataSet: string[][]` (`[Name, IPAddress, MACAddress, Port, URL, Protocol]`) is the
  single source of truth for both the table and topology views — see FR-2.
- **FR-15.4**: A startup block runs once, independent of any control's own `change`/`click` handler,
  setting initial state that HTML alone doesn't express (found via Playwright equivalence testing —
  TC-17's `#end_date` mismatch traced back to this block being missing entirely from the first
  implementation, not just one field):
  - `#start_date`, `#end_date`, `#seeking_date` default to **today's date** (`YYYY-MM-DD`),
    overriding the static placeholder values baked into their HTML (`"2019-09-07"`/`"2018-07-22"`).
  - Disabled at setup, before any `statechange`/SUNAPI response has run: `#timezone`,
    `#unmute`/`#mute`/`#volume`/`#getaudiovolume`/`#talk` (FR-8), `#capture_button`/
    `#capture2_button`/`#minimap` (FR-6), `#bestshotfileter`/`#search_aitimeline`/`#search_timeline`/
    `#forward`/`#backward`/`#speed` (dead or SUNAPI-gated controls, FR-6/FR-7).
  - `#minimap`/`#reconnect`/`#bestshot` also start unchecked (`checked = false`).
  - This is spread across each control's owning module's own `setup*()` function (matching
    `src/shared-v2/`'s per-FR-section split), not one dedicated function — window.ts's original has
    it as one contiguous block (~L380-414) purely because that file is unsplit.
- **FR-15.5**: `initSunapiManager()` (FR-4.5) is guarded against redundant chains by
  `state.sunapiInitInFlight` — **a deliberate divergence from the original, which has no such
  guard at any of its ~12 call sites.** Additionally, `#username`/`#password`'s `change` handlers
  (FR-3.2) only re-init when the field's value actually differs from what's already stored, not on
  every `change` event unconditionally — a native, browser-fired `change` (e.g. blur, moving focus
  to `#use_sunapi_client_checkbox` right after typing credentials) fires even when nothing was
  edited. See [DESIGN.md](DESIGN.md)'s "Deviations from legacy behavior" for the full reasoning
  (found via CPU profiling + live request counting after a real-device performance report, not by
  reading source) and `docs/window-ui/TC.md`'s TC-27. **v2.81**: turning SUNAPI Off cancels a chain
  still in flight (`state.sunapiInitGeneration`): when it settles it re-applies the Off state instead of
  re-checking the switch and re-attaching `player.sunapiClient`, and a failure shows no popup. Turning it
  back On before it settles queues the usual re-run instead (FR-4.11). TC-71.

## FR-16: UI language (`src/shared-v2/` only, every page)

Requested directly by the user (ROADMAP F9, phase 1). The mechanism and its rules are specified in
[`docs/i18n-component/`](../i18n-component/SRS.md); this section lists what the page does with it.

- **FR-16.1**: `window.ts` calls `initI18n(getUiLanguageSetting())` before any other setup, and
  applies every later Settings change with `setLanguage()`.
- **FR-16.2**: ⚙️ Settings starts with a Language section (`#settings_language`,
  `#settings_language_select`): *Auto (browser language)* and 20 languages under their own names.
- **FR-16.3**: translated: `#settings_button`'s label, the Settings title, `#init`/`#disconnect`/
  `#web`, the automatic-discovery checkbox text, the theme label, the Discovery result and Control
  titles, `#discovery_collapse`, recent-device chips, the `#device` connection card (labels,
  placeholder, `#password_toggle`'s label, native TLS proxy checkbox, Connect/Disconnect, the
  certificate button, `#connection_status_text`, `#stream_status`, `#connection_hint`), the device
  summary card, the four Control tab names, and every Settings section (log archive, log panels,
  ONVIF popups, Browser startup, Local WebSocket discovery server, Camera certificate).
- **FR-16.4**: everything else stays English in phase 1 (tab contents, Playback, log panels, discovery
  table, modals, toasts), and camera-supplied messages are shown as received.
- **FR-16.5**: in English the page's text is exactly what it was before FR-16, so every equivalence test
  against the legacy page is unaffected.

## NFR-1: Mobile layout

Requested directly by the user ("모바일에 맞게 레이아웃을 수정해야 합니다 ... 더 공간을 효율적으로
사용하는 레이아웃"). Below a `768px` viewport width, the page must lay out usably instead of squeezing
every fixed-min-width panel into a phone-width screen. CSS-only (`css/window.css`, `css/table.css`,
`src/component/event-timeline/event-timeline.css`); no control's id, behavior, or FR above changes.
Since `css/window.css`/`css/table.css` are re-exported unmodified from `src/shared/css/`, this also
applies to `src/shared/`'s own `window.html`, not just `src/shared-v2/` — **except** for
`#container`/`#left_panel`/`#right_panel`/`#drag`'s own stacking, which FR-2.6 above (revised)
supersedes for `src/shared-v2/` only with a continuous, any-size layout instead of this fixed
breakpoint; `src/shared/` still uses this section's original stacked-breakpoint behavior for those
four elements (`src/shared-v2/`'s own two panels no longer use the `#left_panel`/`#right_panel` ids
at all — see FR-2.6's `#video-panel`/`#control-panel` rename). Full rule list:
[DESIGN.md](DESIGN.md)'s "Mobile layout" section.

## Known dead controls (preserved, not fixed)

Every one of these exists in `window.html`, is sometimes still `disabled`-managed by other code, but
has **no working handler** in the current implementation. The reimplementation (`src/shared-v2/`)
must keep every one of these inert (no listener), not wire them up and not literally reproduce the
`ReferenceError`-throwing `onclick` attributes — see [DESIGN.md](DESIGN.md) for the reasoning.

| Control(s) | Current behavior |
|---|---|
| `#search_aitimeline`, `#search_three_month_aitimeline` | No click handler at all. |
| `#timestamp_date`, `#timestamp_time` | Written to (FR-7.7, both `live` and `playback` modes as of v2.2), never read back — no action exists to use them. (Formerly two separate pairs — `live` mode's own `#timestamp_date`/`#timestamp_time` plus a `playback`-only `#seeking_date`/`#seeking_time` — unified into this one pair.) |
| `#getaudiovolume` | Display-only; written to (FR-8.4), never read despite being editable. |
| `#backup_time` | Completely unreferenced. |
| `#media_record_start` | No handler of any kind. |
| `#media_record_stop`, `#media_record_show` | `onclick="mediaRecordStop()"`/`"mediaRecordShow()"` — neither function exists anywhere in the repo; throws `ReferenceError` in the original. |
| `#instantplayback_start`, `#instantplayback_end`, `#instantplayback_seek_time` | Never read by any code. |
| Instant playback Play/Pause/Seek buttons | `onclick="instantplayback_play()"`/`"instantplayback_pause()"`/`"instantplayback_seek()"` — none of these functions exist; throws `ReferenceError` in the original. |
| `#use_waiting_icon` | `onclick="useWaitIcon()"` — function doesn't exist; throws `ReferenceError` in the original. **`src/shared-v2/` wires it (v2.90, FR-6.15)** to the stream-stall loader. |
| `#displayVideo` | Never referenced by any script. |
| `onchangeiframeonly` | Defined but never wired — `#iframe` uses FR-6.4's shared handler instead. (`src/shared-v2/` wires `#iframe` to its own `onchangeiframe()`, v2.92.) |
| `searchTree()`/`searchObject`, `popupWindow()` | Fully implemented, never called from anywhere. |
