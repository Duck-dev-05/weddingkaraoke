# ViKara Wedding — Business Scope Review & Rationalization

**Assessment type:** Read-only source and workflow review  
**Assessment date:** 2026-12-14  
**Product version in project metadata:** 1.0.0  
**Decision status:** Recommendations only — no implementation authorized  
**Review boundary:** No source, schema, API, UI, or existing document was modified. This report is the only created deliverable.

> This report describes what the checked-in source currently implements. It does not treat historical audit/specification documents as current requirements. No application was launched and no live wedding hardware was available. Automated test/typecheck commands were not run: the execution tool denied them because they may write generated files, consistent with the explicit read-only constraint. Their status is therefore **not verified in this assessment**.

## 1. Executive Summary

ViKara Wedding’s current business purpose is focused and clear: **let a wedding operator search for eligible Karaoke videos through official YouTube services, manage a live singing queue, control a stage display on a second screen, and present event welcome content while maintaining basic event settings and records.** The primary constraints are an operator who must act quickly, guests waiting for turns, a live stage that should not be unexpectedly interrupted, and equipment/network conditions that can change during the reception.

The active application is much narrower than some of its historical documentation. `src/main.tsx` mounts either the operator `App` or the separate TV display. `Sidebar.tsx` exposes two primary destinations (`Kho bài hát`, `Hàng chờ`) and Settings; the catalog and queue are panels within Karaoke. There is no active Guest Portal/QR, Wishes, or Karaoke Registration page in the current navigation or `App.tsx`. The old SQLite tables, request service, types, and CSS remain in the repository. They are legacy persistence/code, not evidence that those are active user workflows. **Keep this distinction: preserve existing tables and event data during any future scope cleanup; do not remove storage as a side effect of removing a retired workflow.**

The principal recommendation is not to add modules. Keep the two-screen, YouTube-based operator workflow and event welcome/configuration capabilities; improve queue/playback transition safety, persistence feedback/recovery, display-state synchronization, and pre-event readiness accuracy; simplify misleading/duplicated controls and obsolete non-operational settings; keep retired QR/Wishes/registration functions out of the active product while preserving legacy data until a separate approved compatibility plan exists. Do not add local Karaoke: the present product deliberately depends on YouTube and must continue to honor YouTube availability and embedding restrictions.

### Overall assessment

| Area | Assessment |
|---|---|
| Product focus | Coherent current scope; two-screen wedding Karaoke operation rather than a general event platform. |
| Core workflow completeness | Usable path exists from search → eligibility validation → queue/direct playback → TV → history. Important transitions and failure recovery need stronger guarantees. |
| Persistence and recovery | Event queue/history/settings are persisted, but persistence errors are not consistently surfaced; in-progress playback is not restored after restart. Backup parsing accepts insufficiently validated data. |
| YouTube compliance | Source uses the official YouTube Data API and official IFrame Player API, and rejects unverified/restricted candidates. Preserve both APIs and all platform playback restrictions. |
| Dual display | Purposeful single-player ownership and external display detection exist. Cross-window full-state traffic is sent on each playback-time update and needs reduction/measurement. |
| Verification | Vitest, Rust tests, typecheck scripts, and Windows CI are configured; execution was denied for this read-only review. Hardware/reconnect testing is not evidenced by the checked-in tests. |
| Current critical findings | No CRITICAL finding is claimed as proven from static inspection alone. HIGH findings below warrant remediation planning before relying on the app at a live event. |

## 2. Current Business Scope Inventory

### Active operator-facing capabilities

1. **Karaoke search/catalog** — Searches YouTube via `src/services/youtubeKaraokeService.ts`, validates metadata and actual embedded playability, ranks relevant Karaoke results, and offers pagination, genre suggestions, tone filters, thumbnails, direct playback, and queue addition (`src/components/TvControlWorkspace.tsx`). The catalog is a set of online search results, not an operator-maintained/persisted song library.
2. **Queue and playback controls** — Add/remove, reject duplicate queue entries, reorder by drag/drop or manual controls, play a queued selection, direct-play a result, seek, restart, pause/resume, mute/volume, next, and optional auto-next (`src/App.tsx`, `TvControlWorkspace.tsx`). Singer/table text is attached to direct queue operations, not a guest registration workflow.
3. **Stage and external TV** — Desktop preview or a dedicated Tauri TV window, monitor enumeration/assignment, fullscreen, reopen/close, display hot-plug handling and state events (`src/externalDisplay.ts`, `src/TvDisplayWindow.tsx`, `src-tauri/src/display_events.rs`). The TV is a presentation surface, not a second intended audio player.
4. **Welcome presentation** — Built-in wedding greeting and optional user-selected local/browser-stored welcome video. Playback falls back to the built-in greeting when the saved file is missing/unplayable (`WelcomeMediaSettingsCard.tsx`, `welcomeMedia.ts`, `src-tauri/src/welcome_media.rs`).
5. **Event identity/settings** — Couple names, date/location and optional logo; display selection; YouTube search preference; auto-next; app volume; audio-device discovery and tests; system output volume/mute on Windows; and settings persistence (`SettingsView.tsx`, `AudioSettingsPanel.tsx`, `DisplaySettingsPanel.tsx`).
6. **History and event backup** — Tracks played songs, provides replay, clears history, exports/imports JSON (`HistoryModal.tsx`, `keepsakeExport.ts`).
7. **Readiness and diagnostics** — Pre-event checklist, YouTube API key status/runtime override, and search/validation telemetry (`PreEventReadinessCard.tsx`).
8. **Operator conveniences** — Hotkeys, theme switch, queue count, toast feedback, branding and fullscreen controls.

### Persisted and retained but not active business workflows

`src-tauri/migrations/001_init.sql` still declares `wishes`, `tv_wishes`, `room_identity`, and `music_requests`; `src/db.ts` and `src/services/musicRequestsService.ts` retain request persistence/lifecycle code; `src/types.ts` includes request types; styles retain wish/QR selectors. Current `README.md` and `ROADMAP.md` explicitly say Guest Portal/QR, Wishes, and Karaoke Registration have been removed from the active scope. The current Tauri command registry in `src-tauri/src/lib.rs` does not register a guest portal/server, and the active app shell has no route or workflow for these tables. Treat these as **legacy compatibility/data**, not current product capabilities.

### Current ownership and data flow

- `App.tsx` owns authoritative in-session playback, queue, event identity, settings, and history state.
- `usePersistentState.ts` writes several of those values to localStorage. In Tauri, `db.ts` also reads/writes snapshots in SQLite. Settings and display theme/config persist separately from the queue/history snapshot.
- When an external TV is active, `App.tsx` sends `TvDisplayState` over Tauri events to `TvDisplayWindow`; the TV player reports progress/end/error back to the operator, which updates the authoritative app state.
- YouTube search/eligibility is handled in the service layer; the stage player uses the official YouTube IFrame API. YouTube playback audio uses the selected browser/system default output, not the app’s saved per-device output selection.
- Welcome-video file inspection and selection cross the frontend/Tauri boundary through `pick_welcome_video` and `inspect_welcome_video`; Windows display metadata crosses through `get_display_metadata`; system audio volume/mute uses Tauri commands.

## 3. Business Logic Audit

### 3.1 Search, song selection, availability

**Evidence:** `src/services/youtubeKaraokeService.ts` performs YouTube Data API search and `videos.list` validation, content/relevance screening, and official IFrame embeddability probing (`youtubeIframeProbe.ts`). `isSongEligibleForKaraoke()` requires a valid YouTube ID, `VALID_KARAOKE`, and `youtubeIframeVerified === true`. Missing key, quota/network failures, unknown eligibility and IFrame restrictions fail closed. `resolveDirectYouTubeSong()` also uses official validation rather than fabricating a playable result.

**Assessment:** This strict eligibility gate is central to the product, preventing obviously unavailable or non-embeddable videos from being offered as playable. It still cannot guarantee a video stays available or playable after validation; that can change between search and stage playback. The stage player maps IFrame errors and reports them to the operator, preserving the queue rather than silently substituting a different video. Keep the operator’s final control over selections and preserve official APIs/restrictions. The product has no local Karaoke fallback; a venue Internet/API/player outage can therefore make Karaoke unavailable. This is an explicit scope boundary, not authorization to bypass YouTube rules or introduce local music playback.

### 3.2 Queue and selection transitions

**Evidence:** `addToQueue()` rejects ineligible songs, the currently playing song, and same-ID entries already queued. Queue order is state-array order. `playFromQueue()` removes the selected entry and makes it current. `advanceSong()` consumes the first eligible item and drops earlier invalid entries. `playSongNow()` removes queued copies of the selected song. `TvControlWorkspace.tsx` offers both queue ordering and immediate action.

**Problems / rules to clarify:**

- The main song-title button invokes direct play regardless of whether that song is already current. Selecting the current title through that control resets time to zero, while the adjacent action buttons have pause/resume semantics. A live operator can accidentally restart a performance by clicking the row/title instead of the clearly labelled control (`TvControlWorkspace.tsx`, catalog song-row action; `App.tsx`, `playSongNow()`).
- The full queue’s “Xoá tất cả” action calls `clearQueue()` immediately. Settings separately includes a confirmation flow for the same destructive action. This is inconsistent and exposes a high-cost misclick during a busy reception (`TvControlWorkspace.tsx`, queue panel; `SettingsView.tsx`, system settings).
- Manual skip records a current song only when playback has reached 15 seconds; natural completion records it. That threshold is a business rule embedded in `advanceSong()` but is not described to the operator. History semantics should explicitly distinguish a completed song from a briefly previewed/restarted song.
- Queue and current playback are not restored as an active session after application restart. Queue/history are saved, but current song, current queue entry, singer, playing state, and position are not part of `DbSnapshot` (`src/db.ts`, `src/App.tsx`). The operator must manually decide how to resume after a crash/restart.
- State changes generally provide success toasts before their delayed database save is known to have completed. This does not meet a strong “saved” postcondition if SQLite fails.

**Recommended business invariants:** A queue entry is consumed exactly once; direct play cannot silently strand/remove an entry without an explicit and visible outcome; a current-song action must not ambiguously restart; reorder/remove/clear never changes the current song; history has one entry per completed/qualified performance; failures preserve remaining queue order and explain recovery.

### 3.3 Playback lifecycle and player state

**Evidence:** `TvOverlay.tsx` mounts one master `YouTubeStagePlayer` when the active song is eligible. The control workspace mounts its master player only when no TV surface is active; TV display uses the same event-owned state. Player progress polls every 500ms and reports time/duration. Play/pause, seek, volume, mute and end/error states flow through `App.tsx`.

**Problems:**

- `handleYouTubeEnded()` has no explicit per-playback idempotency guard. Duplicate/stale end events from a player during a transition could repeat a history/queue transition. A single authoritative state owner is a good foundation but must be paired with an exactly-once transition rule.
- The app sends the whole `TvDisplayState` whenever `time` changes. Since player progress is reported every 500ms, the event includes the queue, song, couple data and potentially a large base64 logo repeatedly. This is avoidable IPC load during the most active workflow (`src/App.tsx`, TV state synchronization effect; `tvDisplay.ts`).
- Selecting/transitioning players as TV connection state changes can remount the YouTube IFrame player. `TvOverlay` and the local player pass `initialTime={time}`, and the player seeks to it on readiness. This is an existing recovery mitigation and corrects the old historical claim that every reconnect necessarily restarts at zero. It does not establish exact continuity or zero interruption; it needs real-device verification.
- If the event app/browser is closed or crashes during a song, the current playback session is lost. Define whether recovery should resume, offer a manual “resume at last known position”, or deliberately return to a safe welcome/paused state. Do not autoplay unexpectedly after restart.

### 3.4 Desktop and External TV

**Evidence:** Windows display-change events are listened to and supplemented by a 4-second monitor poll; settling delays are used after topology changes. TV window creation, placement, fullscreen and close are separated from the desktop UI. The state window protocol uses readiness/progress/end/error/close events. `TvOverlay` receives `initialTime` and the player pauses/plays from app state.

**Assessment:** This is essential and appropriately integrated with the desktop operator workflow. Preserve the Tauri display-event plumbing, `create_tv_window`, monitor metadata, single-player ownership, and synchronization messages. Main risk is the full-state progress broadcast above and absence of automated cross-window/hot-plug tests. A failed or delayed TV-ready/state message is silently ignored in several call sites; operators need visible status that differentiates “screen detected”, “window open”, and “content synchronized”. Real HDMI disconnect/reconnect, multiple-monitor, resolution/scale, minimize/restore, TV sleep/wake, and player handover behavior cannot be confirmed from source alone.

### 3.5 Audio settings and devices

**Evidence:** `audioDeviceService.ts` enumerates live devices, distinguishes unavailable saved IDs, routes a short speaker test to a selected device where `AudioContext.setSinkId` is supported, and runs an isolated microphone level meter that is not connected to speakers. Windows system volume/mute is exposed via the Rust WASAPI implementation. The `AudioSettingsPanel` explicitly states that YouTube Karaoke uses the Windows default output and that ViKara does not process microphone/mixer levels.

**Assessment:** The real business value is pre-event equipment validation, safe microphone input confirmation, and app/system volume control. Device enumeration and isolated microphone testing are useful and focused. However, a persisted `outputDevice` choice only affects the test tone; YouTube playback still uses the Windows default output. This is disclosed in a note, but an operator may reasonably interpret “selected speaker” as the actual music route. The microphone selection similarly chooses the test input, not a live vocal-processing path. Keep the honest boundary; improve wording/action semantics so the operator cannot mistake a test-device selection for actual Karaoke routing. Do not add local audio processing or promise mic mixing that is not present.

### 3.6 Settings, event data, welcome media, backup/recovery

**Evidence:** Event identity is validated and saved explicitly; theme/display configuration use localStorage; core event state also has SQLite persistence; welcome media is inspected before saving and rechecked, and playback falls back to a default greeting if unavailable. JSON backup contains couple/settings/queue/history (`keepsakeExport.ts`).

**Problems:**

- `saveSnapshot()` starts a transaction, clears and rewrites queue/history, and catches write failures internally. `saveWeddingIdentity()` and other write paths also use the same plugin database connection with transactions; writes are not serialized through a common coordinator. Concurrent writes can conflict. Although rollback is attempted, the UI cannot reliably report that the requested change did not persist.
- `resetWeddingEventData()` performs separate deletes/updates without a transaction and does not clear all event-associated legacy state. It currently has no active caller in the current app; do not represent it as an active user workflow. If reused, define its exact scope and atomicity first.
- SQLite open/read failure leaves `dbReady` false and the app displays an informational message that this session will use browser state. The message is helpful but there is no operator-facing retry/recovery state; Settings reports storage mode from “is Tauri runtime” rather than confirmed database readiness. A setting/change in this fallback session may not survive restart or reconcile with SQLite on a later launch.
- Backup parsing checks only that the JSON parses and that `couple` is truthy; arrays and nested song/history/settings records are not structurally validated. Import then trusts these typed values. Malformed or incompatible backup content can yield partial/invalid state. Import is not explicitly confirmed as an overwrite, and reports success before SQLite persistence has been verified.
- The backup does not include active playback state, display monitor selection, theme, or YouTube key. These are not necessarily event data; document clearly which are intentionally excluded and which settings are machine-specific. Do not treat it as a full machine image.
- A welcome-video config stores a path/IndexedDB key, not a backup copy of the media file. Restoring on another computer can restore a reference that does not exist there; the fallback is safe but the dependency should be made explicit.

### 3.7 History, readiness, configuration and diagnostics

History is useful for a wedding-night record and quick replay. It is generated in memory and persisted in the snapshot, but is not an independent append-only record. Keep it and test deduplication/end/skip policies. The “clear history” control has no confirmation (`HistoryModal.tsx`), unlike the queue-clear confirmation in Settings; improve destructive-action consistency.

The pre-event checklist is valuable, but it is not a full end-to-end readiness test: `navigator.onLine` is only a network hint; YouTube health mostly indicates a configured key/recent recorded error rather than making a live API/playback check; audio readiness checks discovered devices, not a successful audible stage path; display refresh is invoked without waiting for its completion before the summary is updated. Its “ready” result should not be treated as proof that a song will play on the selected venue TV/speakers. Improve its evidence labels and validation sequence without adding a new subsystem.

The runtime YouTube API key and latency/cache telemetry can help packaged-build setup and troubleshooting. They are configuration/diagnostic capabilities, not a live wedding task. Keep key visibility protected (password entry), avoid showing the secret, and simplify advanced metrics behind a diagnostic affordance rather than giving them equal prominence with operational controls.

## 4. Scope Classification Matrix

Decision meanings follow the user’s KEEP / IMPROVE / SIMPLIFY / REMOVE / DEFER categories. “REMOVE” below means remove from active product scope; it does **not** authorize deleting legacy database tables, files, or user data.

| Module / Capability | Current Purpose | Business Value | Current Problems | Decision | Justification |
|---|---|---|---|---|---|
| Operator shell and two-destination Karaoke navigation | Reach song catalog/queue and Settings | Essential operator workflow | Catalog and queue are panels rather than distinct routes; active workflow is compact and clear | KEEP | `Sidebar.tsx`, `App.tsx`; no business value in restoring removed navigation pages or filling empty navigation space. |
| YouTube Karaoke search and validation | Find relevant songs, check official metadata, embeddability and actual IFrame playability | Essential song-selection capability | Online/API/key dependency; validation can become stale after search; readiness does not prove live playback | KEEP | Official Data API/IFrame API pipeline is substantive and fails closed. Preserve YouTube use and restrictions. |
| Search result “library” / song catalog | Present temporary online YouTube results and actions | Essential as search results; not a managed song collection | Results are not persistent/operator-curated songs; “library” may overstate stored capability | SIMPLIFY | Describe/operate it as a searchable YouTube catalog. Do not invent local import or local Karaoke. |
| Queue management | Order, remove, reorder, play next/directly, show singer/table | Essential live operator control | Queue clear confirmation differs by screen; selected current song can restart; transitions need idempotency and precise semantics | IMPROVE | Central to live event, directly supported by `App.tsx`/`TvControlWorkspace.tsx`. |
| YouTube playback lifecycle | Start/pause/resume/seek/end/error/next/history | Essential stage operation | No explicit end-event idempotency; current session not recovered after restart; error transitions need live validation | IMPROVE | Retain working official player and add business transition guarantees rather than rewrite it. |
| Desktop operator player/controls | Operate playback when no separate TV window is active | Essential fallback/control surface | Player ownership changes when TV opens/closes and needs handover testing | KEEP | Prevents dependence on a separate display; part of actual playback path. |
| External TV display | Present Karaoke/welcome content full-screen on another display | Essential wedding-day presentation | Full state sent on every progress tick; hot-plug and handover mostly untested automatically | IMPROVE | Preserve all display and Tauri dependencies; reduce traffic and verify recovery. |
| Windows monitor detection/placement/hot-plug | Find and keep TV window on assigned external display | Essential for desktop product | No automated hardware/scale/reconnect tests; status has multiple meanings | KEEP | Necessary shared infrastructure for External TV; existing implementation includes settling/polling. Add verification, do not remove. |
| Welcome greeting | Provide safe default display between performances | Essential fallback presentation | Couple identity currently has fallback demo names in defaults; setup should ensure intended event identity | KEEP | Non-dependent fallback is important when no welcome video exists or file fails. |
| Optional welcome video | Show a couple-provided wedding video while idle | Useful but not required for Karaoke | Media file itself is not included in JSON backup; browser/desktop storage differs | KEEP | It supports actual wedding presentation and has fallback behavior; make portability boundary clear. |
| Audio device discovery / speaker test / mic meter | Validate devices and signal before service | High operational value | Selected output is a test target, not YouTube playback routing; microphone is a non-routing meter | IMPROVE | Keep real checks, make scope and resulting state unmistakable. No promise of mixer/local audio processing. |
| App volume / Windows system volume | Adjust app and system playback level | Essential operational controls | System volume affects the Windows default endpoint and can affect other applications | KEEP | Real effects exist (`YouTubeStagePlayer`, WASAPI); describe app/system distinction. |
| Event identity and event-related settings | Display couple/event details and define autoplay/search behavior | Necessary event setup | Couple save is manual while most controls autosave; current DB readiness can be misreported | IMPROVE | Keep the data and behavior; align save/error feedback with actual persistence. |
| History and replay | Review played songs and repeat a video | Useful event record/operator recovery | History rules for short skip/repeat/end need explicit tests; delete is unconfirmed | IMPROVE | Meaningful supporting capability, less important than live playback but useful after/during event. |
| JSON event backup/restore | Carry event details, queue, history and selected settings | High resilience value | Weak shape validation; incomplete playback/media/machine-specific coverage; success not tied to durable save | IMPROVE | Keep; define backup contract, validate imports and communicate exclusions before claiming recovery. |
| Pre-event readiness checklist | Check network/API, displays, audio and welcome media | High operational value | Several checks are indicative, not actual end-to-end verification; display scan is not awaited | IMPROVE | Retain and make its evidence/limitations truthful; do not expand into a new module. |
| Runtime YouTube key setup | Activate YouTube search in packaged app | Necessary deployment configuration | Key is browser-localStorage configuration and readiness is not a live test | KEEP | Required by current YouTube search; protect entry/display and state API restrictions/quota. |
| Search telemetry inspector | Diagnose search/validation speed and cache usage | Useful for support/pre-event troubleshooting | Not required for normal wedding operation; can distract from essential controls | SIMPLIFY | Retain as secondary diagnostic, not a primary workflow. |
| Hotkeys, theme, decorative artwork | Faster operation and visual presentation | Supporting value | Can compete with limited operator attention; pitch hotkey/state is not tied to playback behavior | SIMPLIFY | Keep genuinely useful shortcuts/theme; remove/disable controls with no effect and avoid growing configuration. |
| Legacy Guest Portal/QR, Wishes and Karaoke Registration business workflows | Former guest intake/moderation features | Not part of current stated business purpose | No active navigation, Tauri guest server command or App workflow; retained SQL/service/types/styles can imply features still exist | REMOVE | Current README/ROADMAP explicitly retire these workflows and app source contains no active path. Keep schema/data and shared queue/player/display infrastructure. |
| Legacy SQLite tables/data for wishes, room identity, registrations | Preserve compatibility/history from earlier product scope | Data-retention/upgrade value, not active business value | Unused tables and retired fields remain; relationships/semantics should not be presumed clean | DEFER | Do not delete or migrate without inspecting installed databases, backups, app versions and external consumers. Maintain read compatibility. |
| Old wishes/QR UI styles and unused request service/type paths | Leftover code for retired workflows | No live operator value | Source-level residue increases ambiguity and future accidental coupling | SIMPLIFY | Inventory dependencies first; remove only in a separately approved cleanup after verifying no hidden imports/data consumers. |
| Local/offline Karaoke library or local music playback | Not implemented in current active product | Possible resilience idea but outside approved scope | Would introduce a different playback/media pipeline and user explicitly prohibits it | DEFER | Explicitly out of scope; no implementation or replacement capability recommended. Keep YouTube-only contract. |
| Historical audit/specification documents | Preserve prior assessments and proposals | Historical context | They describe retired features and some past findings that may no longer apply | SIMPLIFY | Current files are already labelled historical/superseded; keep that distinction, update only if approval later calls for archival cleanup. |
| CI, Vitest and Rust test infrastructure | Catch regressions in current product paths | Essential quality gate | Existing suite focuses on YouTube compliance/audio parser and does not prove DB/cross-window/hardware behavior | IMPROVE | Keep scripts/CI. Add focused tests for actual current critical workflows; run commands only under an approved verification policy. |

## 5. Cross-Module Dependency Analysis

| Dependency | Necessary relationship | Risk/coupling | Recommendation / preserve |
|---|---|---|---|
| YouTube search → YouTube validation → IFrame probe → queue/player | Required. Search candidate is not playable until official checks pass; player failures can invalidate eligibility. | Validation/cache state is in localStorage plus some SQLite metadata; stale validity and runtime errors cross layers. | Preserve both official APIs, validation statuses, IFrame probe and fail-closed gate. Do not skip restrictions or directly fetch media. Test stale-cache/error handling. |
| Queue → current playback → history | Required lifecycle. Queue entry identity/order drives singer display, removal and history transition. | Direct play can remove a duplicate queue item; natural/manual end can race and duplicate state transitions. | Preserve queue IDs and a single authoritative playback owner; define exactly-once transition rules and history policy. |
| Operator App → Tauri TV window → TV player | Required for External TV. Main app owns state; TV sends progress/end/error and renders presentation. | Full state currently serializes on each time tick, including queue/event data; player mount transitions can interrupt/rebuffer. | Keep event names, create-window command, state ownership and window cleanup. Optimize incremental/small updates only after cross-window regression tests. |
| Windows display events → display scanner → window placement | Required shared infrastructure. Disconnect/reconnect changes target and window geometry. | Hardware-specific behavior and non-Windows/browser fallback may differ; monitor identity can change across topology. | Do not remove Rust `display_events.rs`, `externalDisplay.ts`, monitor metadata or TV window lifecycle. Validate real venue arrangements. |
| Event identity/settings → TV greeting and welcome media | Required for event personalization. Welcome file reference is resolved at render time. | Broken/moved media silently falls back; JSON backup cannot carry a local file; default couple names may be mistaken for saved event data. | Keep the built-in greeting and fallback; distinguish configured identity from defaults and document media-path portability. |
| Audio settings → audio tests vs. YouTube player output | Only partly shared today: app volume reaches player; chosen device is used for speaker test; YouTube output is system default; mic is meter only. | Settings state can imply routing/processing that does not exist. | Keep tests and system volume controls; explicitly separate “test speaker” from actual Windows output selection and “test mic” from live mixer. Do not add local Karaoke/audio engine. |
| React state → localStorage and SQLite | Both are persistence owners for queue/event/settings in desktop runtime; localStorage remains browser fallback. | SQLite error/async writes are not represented consistently in Settings; snapshots rewrite queue/history while other operations transact separately. | Preserve local fallback and existing DB/table format until migration plan; improve durable-write feedback, serialization and restart recovery. Do not switch source of truth without migration approval. |
| Backup/restore → event settings/queue/history/media | Backup carries JSON state, not the entire machine or actual media content. | Weak import validation can inject inconsistent state; machine-specific paths/settings may not travel. | Keep JSON backup, define event-vs-machine fields, validate before state replacement, and report durable completion only after save. |
| Retired workflows → legacy schema/services/styles | The request service and retired tables are not needed to operate current queue/player/display. Queue/song tables and display services are shared. | Broad cleanup based on names could accidentally remove songs/queue/history tables, data or shared APIs. | Any future removal must be narrowly scoped; preserve queue/song/history/settings, official YouTube services, Tauri display/audio commands, and all installed legacy records unless separately approved. |

### Data/dependency impact before any future retired-feature removal

Before proposing physical removal of old QR/Wishes/registration persistence, inspect and preserve as required: `wishes`, `tv_wishes`, `room_identity`, `music_requests`, their indexes/check constraints, legacy backup payloads, old app versions that may still read them, `MusicRequest`/wish TS types and helper callers, historical event data, and any foreign-key/upgrade assumptions. Do **not** remove `songs`, `queue_entries`, `history`, `settings`, `app_meta`, Tauri SQL, queue services, YouTube validation, display-event infrastructure, or current event/welcome-media storage as “cleanup.” The safe current decision is to leave data/schema untouched.

## 6. Critical and High-Priority Findings

### CRITICAL

**No finding is labelled CRITICAL on static evidence alone.** In particular, historical documents include severe findings about removed wish/QR workflows; those do not describe current active UI and must not be copied forward without current proof. Runtime failure could elevate a persistence or stage issue, but the read-only source review did not establish confirmed data loss or an always-failing essential path.

### HIGH

**H-01 — Persistence can fail without durable-success feedback; concurrent SQLite writes are not coordinated.**  
`src/db.ts` has several transaction-owning functions, including `saveSnapshot()` (full queue/history replacement), `saveWeddingIdentity()`, and validation/request writes. There is no shared write serialization. Snapshot saves are delayed by 350ms in `App.tsx`, and `saveSnapshot()` catches/only logs errors. Couple save calls `saveWeddingIdentity()` asynchronously and does not surface its boolean result. This makes the UI’s “saved” postcondition weaker than the operator needs and permits transaction collisions on the shared connection. **Impact:** queued/event changes may not be durable across restart without an obvious actionable failure. **Evidence:** `src/db.ts` transaction and catch blocks around `saveSnapshot`, `saveWeddingIdentity`, and other writers; `src/App.tsx` persistence effects and `handleCoupleChange()`.

**H-02 — App restart/crash has no defined active-song recovery workflow.**  
`DbSnapshot` includes couple/settings/queue/history only. Current song, singer, queue-entry identity, playing state and playback position are in React state, not restored event data. **Impact:** interruption or restart during service loses the active turn context; operators must reconstruct manually and may duplicate/skip turns. **Recommendation:** approve a deliberate recovery policy (safe paused/manual resume, not silent autoplay) before implementation. **Evidence:** `src/db.ts` `DbSnapshot`/`readSnapshot`; `src/App.tsx` state initialization.

**H-03 — TV synchronization emits the whole state on each progress tick.**  
`YouTubeStagePlayer` reports progress every 500ms; the `App.tsx` TV state effect includes `time` and emits `tvStateRef.current`. The payload carries queue and couple data, including optional base64 logo content. **Impact:** unnecessary serialization/IPC traffic and potential lag at a high-value point in live operation. **Evidence:** `src/components/YouTubeStagePlayer.tsx` master poll; `src/App.tsx` state effect dependencies and `emitTo`; `tvDisplay.ts` payload shape.

**H-04 — YouTube requires live Internet/API/player access, with no in-scope offline song path.**  
The active catalog is online YouTube search and stage playback is a YouTube IFrame player; the stored `SONGS` list is empty. The service fails closed on missing API/network status. **Impact:** venue Internet/API limits or YouTube availability can prevent new search and/or stage playback. This is an architectural dependency, not an invitation to add local Karaoke or bypass YouTube. **Recommendation:** make it an explicit pre-event acceptance condition and verify the real network, API key/quota and a representative eligible embedded video on the actual rig. **Evidence:** `src/data.ts`, `youtubeKaraokeService.ts`, README current scope.

### MEDIUM

**M-01 — A title click can restart the currently playing song.** The main catalog title action calls `playSongNow()` even for the current result, resetting time to zero; adjacent controls toggle play/pause. Make current-song action behavior consistent and predictable.

**M-02 — Queue clear has inconsistent destructive-action protection.** Full Queue calls `onClearQueue` immediately, while Settings uses a confirm step. History clear is also immediate. Use one safety rule and ensure cancellation has no side effects.

**M-03 — Backup import validation and completion claims are too weak.** `parseWeddingBackupJson()` checks parseability and `couple` presence but not record shapes/version; the handler trusts arrays and announces success before persistence. JSON media paths are references only. Treat the backup as an event-data export, not full app/device recovery, unless explicitly expanded and approved.

**M-04 — Readiness status is not an end-to-end playback test.** `navigator.onLine`, key presence/recent API error, discovered audio devices and a separately invoked display scan do not prove playback on selected venue equipment. Label each check as observed/tested/unverified, await the scan, and require a deliberate test song/speaker confirmation for an operational “ready” claim.

**M-05 — Per-device output selection does not route YouTube Karaoke.** It selects a target for the test tone; actual YouTube audio uses Windows default. The panel discloses this, but the interface exposes saved selection and a device list that can be mistaken for playback routing. Keep the mixer/Windows boundary explicit.

**M-06 — End events and session handover need exactly-once behavior tests.** `handleYouTubeEnded()` has no per-playback idempotency token. TV `initialTime` is implemented, so historical claims of guaranteed restart at zero are stale; actual reconnect continuity still needs hardware testing.

**M-07 — Event backup does not represent active session or media payload.** Current playback and the welcome video file are not backed up; event JSON may contain only a local path/key. Document these exclusions and support safe recovery without pretending the media was copied.

**M-08 — Runtime tests do not verify database, Tauri synchronization or physical displays.** CI scripts exist, but checked-in Vitest examples are concentrated on YouTube compliance, audio-device normalization and malformed JSON; Rust unit tests in the visible source target welcome-media inspection. No DB write/concurrency, real Tauri two-window, end-idempotency, or physical multi-monitor evidence was reviewed. Automated execution was denied in this assessment.

## 7. Recommended Future Business Scope

### Essential modules to retain

- Operator shell with song search/catalog and live queue.
- Official YouTube search/metadata validation and official IFrame playback eligibility checks.
- A single authoritative playback/queue state with deliberate play/pause/seek/next/history handling.
- Desktop operator controls plus External TV display, display selection, fullscreen and hot-plug recovery.
- Built-in welcome screen and optional welcome video with a safe fallback.
- Couple/event identity, practical event settings, audio/device tests and system/app volume distinction.
- Play history and validated event backup/restore.
- Pre-event operational checks and restrained diagnostics.

### Existing workflows requiring improvement

1. Specify exactly-once queue-entry and end-event transitions, plus explicit direct-play/restart/skip behavior.
2. Make event/queue/history persistence completion observable; avoid reporting a durable success before SQLite resolves.
3. Define restart recovery as safe and operator-controlled; do not autoplay unexpectedly.
4. Bound TV IPC to state changes that matter and preserve fast synchronization for controls/seek; keep media playback to one master player.
5. Validate imported backups before replacing state and state precisely what backup omits.
6. Make readiness checks reflect real observations and deliberate tests, not optimistic status inference.
7. Clarify audio output selection as test-only unless routing is actually supported by the current player environment.
8. Use consistent confirmation for irreversible queue/history operations.

### Capabilities to simplify

- Treat “Kho bài hát” as online search results rather than an implied persistent library.
- Keep detailed API latency/cache metrics secondary to daily operations.
- Keep only settings with a current consumer. Existing persisted fields that have no visible/current playback effect should not be exposed as active promises; do not remove schema columns without a migration/data review.
- Keep display/theme/hotkeys supportive, not a reason to expand navigation.

### Capabilities to remove from active scope

- Guest Portal/QR, Wishes intake/moderation/presentation and Karaoke Registration are already absent from active navigation and current app workflow and are explicitly retired in README/ROADMAP. Keep them out of the product scope. A later approved code cleanup may remove dormant workflow implementation only after checking imports and data consumers; do not delete legacy tables or records as part of this assessment.

### Capabilities to defer

- Local/offline Karaoke and local music playback are explicitly prohibited by this request and must not be proposed as a recovery workaround.
- Reintroducing QR, Wishes or registration workflows is not necessary to the current wedding-day purpose.
- Broad architectural rewrites, new event modules, new service integrations and navigation expansion are not recommended.
- Physical migration/deletion of dormant schema/data is deferred pending compatibility and installed-data analysis.

## 8. Features Recommended for Removal

| Recommendation | Current state | Affected dependencies/data | Safe scope boundary |
|---|---|---|---|
| Remove QR guest intake from active product scope | Already absent in current app route/navigation/Tauri command registry; remnants may exist in historical text or CSS. | Historical LAN server/request payload concepts, client/session dedup assumptions if present in installed older versions, room identity/code data, docs/styles. | Do not add it back. Do not delete shared `queue_entries`, `songs`, `history`, YouTube, Tauri event or display code. Preserve installed event data. |
| Remove Wishes as an active workflow | Already absent from current UI; `wishes`/`tv_wishes` tables and wish-related styles remain. | `wishes`, `tv_wishes`, foreign-key relation/indexes, old backup JSON fields, legacy event data. | Leave schema and records untouched. Remove implementation/storage only in a separately approved migration with backup-reader and data-retention policy. |
| Remove Karaoke Registration as an active workflow | No current registration screen/route or request service integration in `App.tsx`; dormant service/tests/types/`music_requests` table remain. | `MusicRequest` types/service, repository functions, lifecycle columns/indexes, request history/status data, old backups; queue entries can be shared business records. | Leave table/data and shared queue/player persistence intact. Verify all application and upgrade consumers before any future code/table removal. |
| Remove inactive settings/fields only after usage proof | Several legacy stored settings/columns (e.g. old wish/local-audio-related state) remain beyond what active controls consume. | SQLite schema/migration history, localStorage snapshots, JSON backup compatibility, user-saved values. | First confirm no current read/write or downgrade/upgrade dependency. Prefer hiding/clarifying unsupported settings over destructive schema cleanup. |

No code, API, table, file, component or data is deleted by this report.

## 9. Features Requiring Improvement

### Priority 1 — before operational reliance

- **Durable state and failure communication:** define write ownership, coordinate SQLite writes, surface failures to operators, distinguish database-unavailable state from confirmed browser-only mode, and ensure restart does not silently discard changes.
- **Queue/playback transitions:** add one rule for playing the current song from every control, queue consumption and history exactly-once semantics, stale end-event handling, and safe restart recovery.
- **External TV sync:** avoid serializing full static/heavy state on every progress tick while preserving prompt control/seek updates; prove TV reconnect and desktop↔TV player handover on supported Windows rigs.
- **Pre-event checks:** separate “detected” from “tested”; verify API access/quota and embedded eligibility intentionally, wait for display scan completion, and test actual default speaker path.
- **Backup safety:** validate each field and supported version, preview/confirm destructive replacement, wait for persistence success before success toast, and document that media files/current playback/machine-specific output and monitor settings are not necessarily included.

### Priority 2 — consistency and operator safety

- Normalize queue-clear/history-clear confirmations.
- Make song row/title and explicit play/pause controls consistent.
- Clarify device settings as “test speaker” and “test microphone”; distinguish app volume, Windows master volume and physical mixer control.
- Define history treatment for manual skip under 15 seconds and repeated play.
- Ensure storage-mode messages reflect actual SQLite initialization rather than only Tauri presence.
- Keep diagnostic telemetry secondary and maintain historical-document labels.

## 10. Acceptance Criteria for Essential Workflows

These are business acceptance criteria for a later approved implementation/release; they are **not** statements that the current build has passed them.

### A. Song search and eligibility

- Search sends requests only through the official YouTube Data API; playable selection requires current eligibility and confirmed official IFrame playability.
- Missing/invalid key, quota exhaustion, timeout, network loss, unavailable/private video, embedding restriction, and unknown status produce a clear operator-facing state and do not enter an eligible queue.
- A video that becomes unavailable after selection produces an explicit error; the current queue order and unrelated songs are preserved, with no silent alternate-video substitution.
- No behavior bypasses YouTube Data API or IFrame restrictions; do not extract/download/locally play YouTube media.

### B. Queue and playback

- Adding a song already playing or queued does not create an unintended duplicate; every denial explains why.
- Direct play, queued play, manual next, natural end, pause/resume, restart and seek each have explicit preconditions and predictable outcomes.
- Playing the current selection from any control does not unexpectedly restart; restart is explicit and consistent.
- A queue entry is consumed at most once. Duplicate/stale player-ended events cannot skip another singer or duplicate history.
- Remaining queue order is unchanged on player failure; manual reordering/removal/clear affects exactly the requested queued items and never silently changes current playback.
- History contains one record per policy-qualified performance with correct song, singer, key and time. Short previews/aborted playback follow a documented rule.

### C. Desktop and External TV

- In desktop preview and external-TV mode there is one intended audio/clock master, not two audible players.
- Opening/reopening TV, minimizing/restoring the desktop, unplugging/reconnecting HDMI, changing TV resolution, or TV sleep/wake does not cause an unannounced new song, duplicate end transition, queue mutation or loss of a material playback position.
- Control changes and seek reach the TV promptly; progress sync does not repeatedly serialize oversized unchanged identity/queue/logo data.
- TV unavailable/unsynchronized states are visible to the operator; a safe default welcome presentation is shown when no eligible song/media is available.
- Test with supported Windows, multiple physical monitors, mixed scaling/resolution, unplug/replug, and a representative full-length performance.

### D. Audio and readiness

- The UI makes a truthful distinction between app volume, Windows default output/master volume, a speaker test target and any physical mixer controls.
- Microphone test meters the selected/declared input, routes no microphone audio to speakers, releases device tracks on stop/unmount, and reports permission/device loss.
- “Ready” only means the checks actually completed; network/API status, TV connection/window, speaker path, and welcome media each show separate evidence and timestamps.
- The operator can complete a real test playback at venue with the actual TV/speaker/mixer configuration before guests arrive.

### E. Settings, backup, restore, restart

- Invalid/corrupt/imported backup content is rejected before any state replacement; supported legacy versions are handled explicitly.
- A successful import is atomically durable before success is reported; failure leaves the prior persisted state intact and offers a clear recovery path.
- Export/restore explains whether it includes current playback, local media bytes, machine-specific display/audio choices and API configuration.
- A missing welcome video after restore/restart falls back safely and reports a recoverable warning.
- SQLite initialization/write error is not reported as durable success; browser-only fallback is visibly identified and recovery does not overwrite a valid database with stale browser state.
- Restart recovery follows an explicit safe policy, with no unexpected autoplay and no false history entry.

## 11. Recommended Implementation Roadmap

**Phase 0 — Approval and baseline**  
Review this report and select the proposed product scope. Confirm no reactivation of retired workflows or offline/local Karaoke. Record supported Windows/monitor/audio environment and decide active-session restart policy. Capture baseline event data/backup procedures. Do not modify scope until approved.

**Phase 1 — Persistence and recovery contract**  
Audit all SQLite writers on the shared connection; define one transaction/write-coordination rule, durable result/error UI, startup recovery behavior, exact event snapshot contents and backup contract. Validate data migration compatibility before proposing any schema changes. Add focused persistence/backup tests before changing behavior.

**Phase 2 — Playback and queue invariants**  
Specify direct-play/current-song behavior, queue-consumption identity, history threshold and exactly-once end/skip semantics. Implement only the approved behavior. Test duplicate end events, failures, empty/invalid queue entries, restart/restore and repeated controls.

**Phase 3 — Desktop/TV and operational readiness**  
Reduce redundant TV state traffic without weakening seek/control sync. Test player ownership handover and reconnect recovery on actual Windows hardware. Revise readiness evidence and audio-device labels/expectations without introducing new playback engines or bypasses.

**Phase 4 — Operator safety and scope cleanup**  
Unify queue/history destructive-action confirmation, clarify direct play, clarify backup omissions and settings persistence. Only after import/dependency/data review, propose a separate approved cleanup for retired workflow code/styles. Keep old tables/data unless a specific migration and retention decision is approved.

**Phase 5 — Release verification**  
Run the approved typecheck, frontend tests, production build and Rust tests in an environment that permits their generated outputs; run live YouTube, Tauri dual-window and physical monitor/audio acceptance scenarios. Record passed/failed results. Do not mark readiness complete from source inspection or unit tests alone.

## 12. Risks and Regression Testing Requirements

| Risk | Severity | Validation required |
|---|---|---|
| SQLite write collision or error hidden from operator | HIGH | Inject failed writes and overlapping snapshot/identity/validation writes; verify transaction rollback, last valid event state, visible status and restart result. |
| Restart during an active song loses turn context | HIGH | Restart/crash simulation while playing, paused, transitioning and just after completion; verify approved safe recovery policy and no surprise autoplay. |
| TV state IPC becomes slow under large logo/queue | HIGH | Profile event payload sizes and update rates with maximum accepted logo, long queue and 500ms progress; verify controls/seek and display remain responsive. |
| Venue Internet/API/YouTube fails | HIGH | Test offline startup, API key missing/invalid, quota, interrupted search, loss during playback and recovery. Verify no restricted-path workaround and communicate product limitation. |
| Duplicate end/progress events skip queue item or duplicate history | MEDIUM–HIGH | Unit/integration tests for duplicate/out-of-order events and near-simultaneous manual next/player end. |
| Misclick clears queued songs or history | MEDIUM | Verify consistent confirmation, cancellation behavior, focus/keyboard behavior and no accidental execution. |
| Backup import is malformed or from old version | MEDIUM | Fuzz/type-shape tests, legacy fixture tests, oversized input, missing fields, invalid dates/song objects/settings and failure during persistence. |
| Output device differs from tested device | MEDIUM–HIGH | Select HDMI/Bluetooth/default, confirm test tone target and actual YouTube output separately; unplug selected device mid-event and observe truthful UI. |
| Display topology changes during performance | HIGH | Real Windows tests across HDMI/DP/USB-C, mixed DPI, multiple TVs, unplug/replug, resolution change, TV sleep/wake, minimized operator, window close/crash. |
| Welcome video path becomes unavailable after restore | MEDIUM | Move/delete source file, restore on another machine, unsupported codec/corrupt file; verify safe greeting fallback and warning. |
| Retired-feature cleanup damages shared data or current workflows | HIGH | Before any removal, inspect current and installed DB versions, legacy backups, schema relationships and imports; regression-test queue/song/history/settings/display persistence. |
| Test command/build results misrepresented | MEDIUM | Record actual command output and environment. In this review, test/typecheck/build were **not run** due tool denial under read-only constraint. |

### Test inventory observed in source

- `package.json` defines `npm run typecheck`, `npm test` (Vitest), `npm run build`, and `npm run test:rust`.
- `src/__tests__/compliance.test.ts` wraps the YouTube compliance suite, tests audio-device normalization/revalidation, and rejects malformed JSON parsing.
- `.github/workflows/ci.yml` runs frontend typecheck/test/build and `cargo test` on Windows.
- `src-tauri/src/welcome_media.rs` includes inspection tests. No source evidence was found here for SQLite concurrency/restore tests or automated desktop/TV physical-display synchronization tests.
- The above tests/CI are configured, not verified as passing in this assessment.

## Assessment conclusion

ViKara Wedding should remain a **focused, YouTube-based wedding Karaoke operator and TV presentation application**. Its active functionality is already appropriately narrower than historical versions. Preserve the official YouTube path, queue and history, Tauri/Windows dual-display infrastructure, event identity, safe welcome fallback, and practical audio/device checks. Prioritize durable persistence, predictable queue/player transitions, truthful readiness/audio semantics and measured TV synchronization. Keep QR/Wishes/registration retired and retain legacy data/schema until an independently approved compatibility decision. Do not add local/offline Karaoke, new modules, or unnecessary navigation.

**No recommendations in this report have been implemented.**
