# ViKara Wedding — Phase 2: Multi-Display Presentation & HDMI Lifecycle

Date: 2026-12-16  
Status: **Pre-implementation source audit and design report**  
Scope completed here: inspect existing source and document findings before application-code implementation. No Phase 2 presentation behavior has been implemented in this pass.

## Executive summary

Phase 1 established source-level display enumeration and topology detection, with automated tests. Its report explicitly says no Windows desktop runtime, HDMI hot-plug, TV/LED, or three-monitor hardware testing occurred. Phase 2 therefore starts without hardware-verified evidence.

The current project already has one External / TV window, display scanning, topology-change notifications, delayed rescans, playback-state events, and a Tauri/React operator workflow. However, it does **not** implement configurable Main LED and Secondary LED roles, a gallery, or synchronized multi-display Wedding Video.

The source audit identified three high-priority safety gaps before event-grade multi-display work:

1. **A missing saved monitor is not fail-closed.** `scanDisplays()` can select a different non-primary display when the configured monitor ID is absent. That risks opening content on an unintended screen, contrary to Phase 2 cold/hot-plug requirements.
2. **The external TV WebView owns the active YouTube and Welcome-video player.** When active display detection is lost, the lifecycle closes/destroys the TV window. Destroying its player can interrupt audience playback/audio. App-level song/queue state may remain, but this is not equivalent to preserving the media session.
3. **The configured output-device preference is not visibly applied to the active media elements.** Source references show it is used to resolve the audio-settings selection and route a test tone when supported; the inspected YouTube and Welcome `<video>` player components have no selected-output routing. System volume/mute code controls the Windows default multimedia endpoint.

These are source-inspection findings, not proof of behavior on actual Windows hardware. The implementation should begin with fail-safe role resolution and stable playback/audio ownership, then add secondary roles. Real hardware testing remains mandatory before event-day readiness.

## 1. Existing architecture and changes made

### Phase 1 and current display scan

The Phase 1 report and current source show:

- `src/externalDisplay.ts` calls Tauri `availableMonitors()`, `currentMonitor()`, and `primaryMonitor()`, then invokes native display metadata and topology commands.
- Windows metadata/topology comes from `src-tauri/src/display_events.rs`, using `QueryDisplayConfig`, `DisplayConfigGetDeviceInfo`, and `EnumDisplaySettingsW`.
- A Win32 hidden-window thread listens for `WM_DISPLAYCHANGE` and `WM_DEVICECHANGE`. React receives `vikara-display-changed`, schedules settling scans, polls every two seconds while visible, and scans on focus/visibility return.
- Monitor IDs are typically Tauri monitor names such as `\\.\\DISPLAYn`, with geometry fallback when names are absent. These names are not guaranteed permanent physical-device identifiers.
- The Phase 1 correction compares names first where both are available and classifies topology using active paths. Phase 1 report records automated coverage, not hardware verification.

### Current output-window architecture

- `src-tauri/src/lib.rs` creates the main operator window at startup.
- The `create_tv_window` command creates one window with the label `tv-display`, route `index.html?display=tv`, hidden initially, undecorated, and non-resizable.
- `src/externalDisplay.ts` has a singleton label and in-flight promise to reuse/move this single window. It positions/resizes with physical monitor coordinates, then optionally sets fullscreen and shows it.
- The current setting is `TvDisplayConfig { autoOpen, monitorId }`, saved in browser localStorage under `vikara.tvDisplay.v3`. There are no Main LED and Secondary LED selections or a secondary role.
- On main-window focus, native code can unminimize/show the TV window and sets it fullscreen when needed. This path does not consult the React `tvFullscreenDesiredRef`; behavior should be checked before relying on a non-fullscreen preference.

### Changes made in this pass

No application source was modified for Phase 2. This Markdown file records the audit, risks, and proposed implementation/verification order as requested (“MD files first”).

## 2. Display-role implementation

### Current status

| Role | Current implementation |
|---|---|
| Display 1 — Operator | Main Tauri window contains operator controls and application state. No topology-driven code intentionally moves the main window. |
| Display 2 — Main LED | One configurable monitor selection for the current TV window. No semantically named Main LED role. |
| Display 3 — Secondary LED | Not implemented. |
| Synchronized secondary presentation | Not implemented. |
| Independent Wedding Gallery | Not implemented. |
| Mirror role | Not implemented as an app role. Windows Duplicate topology is treated as a non-Extend mode by current logic. |
| Disabled role | No explicit secondary display role exists. |

The current automatic candidate selection is based on current candidates and primary/app monitor identity, not an assigned semantic display role. It must not be used to silently select a replacement Main LED if the saved Main LED becomes unavailable.

### Recommended minimal design before implementation

1. Persist explicit **Main LED selection**, **Secondary LED selection**, and a `secondaryRole` enum (`synchronized`, `gallery`, `mirror`, `disabled`). Default Secondary role should be `disabled`.
2. Preserve the existing `monitorId` preference as a migration source for Main LED only. Do not interpret `DISPLAY2`/`DISPLAY3` ordinals as venue roles.
3. Separate “currently visible Windows logical monitor” from “selected presentation target”. A missing or ambiguous saved target must remain unavailable and request operator selection; it must not fall through to another display.
4. Prefer a Windows target device path/monitor PnP identity when available, but still treat it as best-effort. Show friendly name, connection, resolution, scale, and current availability; handle name/identity change as an operator-confirmed reassignment. A monitor name alone is not durable identity.
5. Treat Windows Clone/Duplicate as one logical desktop role for ViKara window creation; do not create a second app window for a display Windows is already mirroring. On Extend, distinct selected logical targets can have separate windows.
6. Keep operator window creation/position independent from stage-window recovery. A display event must never move or recreate the operator window.

## 3. Cold Plug results

### Evidence

Source inspection shows an initial scan is performed after React startup. The scan asks the current OS for monitor objects and active topology; it is not a prelaunch cache. It does not prove the returned data on a specific graphics adapter, EDID, LED processor, dock, or WebView2 runtime.

| Startup case | Current source-level behavior | Verification status |
|---|---|---|
| Laptop only | Scan should return the current primary/logical monitor; no TV candidate | Source inspected; not run live for Phase 2 |
| Laptop + Main LED, Extend | One TV candidate can be selected and a single TV window opened | Existing path inspected; no hardware run |
| Laptop + Main + Secondary, Extend | Multiple candidates are enumerable; only one TV window/monitor preference exists | No role separation; not hardware verified |
| Duplicate | Topology classifier reports duplicate and existing app falls back to Desktop Mode/closes TV window | Unit/source behavior only; no runtime run |
| PC Screen Only | No external presentation target; Desktop Mode remains | Source behavior only; no runtime run |
| Different primary assignments | `primaryMonitor()` and app monitor are queried on each scan | Not hardware verified |
| Different resolutions/scaling | Tauri physical bounds and `scaleFactor` drive placement | Not hardware verified; saved target fallback remains a risk |
| Saved target absent at startup | Current scanner may choose another candidate | **Confirmed unsafe mismatch with Phase 2 requirement; must change to fail-closed** |

## 4. Hot Plug results

### Detection path

The source supports a change-notification path (Win32 messages), rescan settling delays, a visible-window polling fallback, and focus/visibility rescans. It rebuilds the monitor scan rather than holding the old monitor list as the only source of truth.

### Lifecycle risks

- On transition to a mode where there is no selected external target, `syncExternalDisplay()` calls `closeTvWindow()`. The close path destroys the single external webview. Current source does not stage/preserve a second player in the operator window before destroying the active one.
- If an existing target remains in Extend mode, `needsPlacement()` checks the current window position/size and can reposition it on the new monitor object. It checks center-inside and undersized bounds, but Phase 2 has no role-specific recovery validation or identity confirmation.
- Settling timers are cancelled/replaced on each change event. Existing `openInFlight` prevents concurrent calls through one frontend function, but full repeated unplug/replug destroy-create races have not been runtime-tested.
- Errors are caught/logged in several sync/open paths. Not every failed placement produces an operator-facing unavailable/ambiguous-target state.
- The scan’s saved-monitor fallback can change target during hot-plug instead of retaining an unavailable role pending operator confirmation.

### Requested hot-plug cases

Connect/disconnect/reconnect Main and Secondary, primary changes, resolution/scaling changes, Win+P changes, and changing display order are **not runtime verified**. Current source indicates a rescan will usually be requested, but this is not sufficient to claim safe role restoration or preserved playback.

## 5. TV power and HDMI signal handling

Windows monitor enumeration is not a reliable TV power or visible-signal sensor.

| Situation | Current detection capability | Safe Phase 2 policy |
|---|---|---|
| TV off while HDMI/EDID remains enumerated | Likely still appears as a monitor; source cannot confirm the panel is visibly on | Keep session/window state; report “display detected, output visibility unknown”. Do not claim TV disconnected. |
| HDMI cable removal, OS removes target/path | Display/topology messages and rescans may detect removal | Mark only that Windows target is unavailable; preserve operator state and playback master. |
| HDMI signal loss with target still enumerated | No reliable source signal detector identified in current code | Report unknown; do not infer signal loss from monitor presence or lack of visual confirmation. |
| TV power restored | If Windows target remains or is re-enumerated, scans can discover it | Revalidate identity and operator role before restoring the presentation window. |
| LED processor restart | May trigger target removal/re-enumeration or only transient output interruption depending on processor/driver | Debounce/revalidate; ensure single window per role. Hardware-specific test required. |

No software-only signal/power guarantee should be claimed without hardware exposing a reliable state. If only logical presence is available, UI must label that fact accurately.

## 6. Main LED recovery

### Current behavior and risk

- The external `TvOverlay` creates the YouTube IFrame player with `isMaster`, and it sends progress back to the main app every 500 ms through `TV_PROGRESS_EVENT`.
- On display topology loss, existing sync closes/destroys the TV window. The app’s current song, queue, session ID, and last received time are React state in the main app, but the active player and its sound are inside the destroyed TV WebView.
- Restoring the window passes the latest `tvStateRef` to it; this may recover a recent YouTube time position, but playback continuity/audio during the missing-display interval is not preserved by the current master/follower architecture.
- Therefore the requirement “karaoke playback and audio continue uninterrupted on Main LED failure” is **not currently satisfied by source architecture**.

### Recommended safe ownership

Use one playback/audio authority that remains alive independently of removable audience displays (preferably an operator-owned hidden/offscreen-but-valid media host only if Windows/WebView2 audio behavior is proven, or an operator-side playback surface). Stage windows should be muted followers. Avoid destroying the audio master on display changes. Before selecting the exact host, verify autoplay, audible output, hidden-window throttling, WebView2 lifecycle, and configured output routing on actual Windows hardware.

If continuous Main LED output cannot exist while its physical target is absent, preserve the canonical master and current timeline, show operator “Main LED unavailable”, and resume the stage follower on reconnect. Queue/current session should not restart.

## 7. Secondary LED recovery

There is currently no secondary window or independent secondary state. Adding it requires a per-role window lifecycle keyed by validated target and role, with:

- one window max for each enabled role/target;
- Disabled meaning no window;
- independently degradable Secondary role so its removal cannot close/recreate Main LED;
- explicit unavailability without automatic target substitution;
- idempotent reconnect handling and state resynchronization from the canonical application session;
- no window for a secondary target that is the same Windows logical source in Clone mode.

No Secondary hot-plug/recovery case has been implemented or tested.

## 8. Wedding Video synchronization

### Current player mechanisms

- Karaoke YouTube playback has a central React time/session state and event-based progress from the TV master.
- `YouTubeStagePlayer` has an `isMaster` option, mutes non-master players, accepts `initialTime`/`syncTime`, and seeks a passive follower if its current time differs by more than 1.5 seconds when a new `syncTime` prop is received.
- Current TV and operator call sites shown in source use the player as `isMaster`; no configured Secondary synchronized player is mounted.
- `WelcomeVideoLayer` uses a local HTML `<video>`, seeks to 0 on component/media mount, plays independently, and has no current-time event channel or external synchronization clock. Reopening it restarts from the beginning.

### Assessment

The passive YouTube follower is a possible starting point for synchronized karaoke, not a delivered multi-display synchronization system. It uses independent YouTube player instances, has coarse tolerance, may buffer differently, and has no demonstrated sub-second phase lock. YouTube may impose platform behavior and autoplay restrictions. Do not promise frame-accurate sync.

For Wedding Video, a future implementation needs a canonical timeline with media identity, play/pause/seek state, monotonic timestamp/position, follower muted state, reconnection snapshot, and periodic drift correction. Both HTML video instances must be muted on secondary outputs; only one owner may generate audio. Set explicit acceptable drift tolerance after venue testing. The canonical player should survive target window removal. Late reconnect should load same source at canonical time and catch up safely.

No synchronized Wedding Video behavior exists today.

## 9. Independent Wedding Gallery

No wedding photo library, slideshow/gallery state, gallery renderer, or gallery window exists in inspected source. Existing Welcome Video configuration supports one selected local file, stored as a local path or IndexedDB reference and displayed as a looping Welcome/Idle video. That is not an independent Gallery and must not be repurposed without explicit UX/media requirements.

A minimal later gallery design should define allowed media sources, ordering, slideshow timing, video selection, role persistence, stop/disable behavior, and recovery. Gallery video must be muted and must not touch Main LED playback state. Avoid implementing media import/asset management until its storage and operator workflow are specified.

## 10. Audio safety verification

### Existing mechanisms

- `YouTubeStagePlayer` supports a master/follower distinction; non-master YouTube players are muted.
- `WelcomeVideoLayer` directly controls the `<video>` element’s `volume` and `muted` props and can play audible content on its host window.
- `src/services/audioDeviceService.ts` discovers media devices and uses `AudioContext.setSinkId()` for a **speaker test tone**, when available.
- `AppSettings.outputDevice` is persisted and settings resolve availability, but the inspected active YouTube/Welcome media components do not accept or apply the selected output device.
- `src-tauri/src/system_audio.rs` reads/writes the default Windows multimedia render endpoint volume/mute using COM/WASAPI endpoint calls; this is system-default endpoint control, not proof of per-WebView output routing.

### Assessment

Source inspection does **not** verify that active playback honors the selected output-device preference. HDMI topology changes can also change Windows’ default render endpoint independently of the ViKara selection. Audio routing behavior must be resolved and separately tested before claiming “existing audio-output control remains authoritative”.

Safe design constraints: exactly one audible owner for synchronized presentation; secondary players/gallery explicitly muted at the media element/player level; never change the selected output device as a side effect of display scans; no secondary `<video>` autoplay with audio; test actual HDMI audio endpoints and disconnect/reconnect behavior on Windows.

## 11. State persistence and errors

- Main app state (current song, queue, time, playing/mute/volume state, event settings) is React state. Queue, history, couple, and settings also use local persistence/SQLite snapshot flows.
- The TV display config is separately persisted in localStorage (`vikara.tvDisplay.v3`), currently only `autoOpen` and one `monitorId`.
- Welcome media config is part of application settings and can refer to a local path or IndexedDB media key.
- `tvStateRef` is rebuilt from current app state and sent to the TV webview; READY causes state resend. This is a useful recovery snapshot, but it is not a durable timeline for local video and does not maintain an active player after the TV is destroyed.
- Display scan and window errors are caught/logged; settings can show a saved monitor unavailable warning, but current selection fallback can still select another candidate.
- Phase 2 should keep role preferences small and versioned, normalize invalid/corrupt config, retain unavailable selections for recovery, and not store array indexes as identities.

## 12. Automated regression coverage

### Existing coverage

Phase 1 report records the following latest verified suite results:

- TypeScript typecheck: passed.
- Frontend Vitest: 7 files / 50 tests passed, including mocked display enumeration cases.
- Production build: passed, with existing bundle-size and dynamic-import warnings.
- Rust tests: 41 passed, including active topology classifier tests.

This pass did not modify code and did not rerun those suites. The cited result is from the completed Phase 1 verification.

### Missing Phase 2 test coverage

No dedicated automated tests currently verify the lifecycle scenarios below. Before implementation is considered complete, add pure reducer/state-machine or mocked Tauri tests for:

- role assignment, Disabled role, duplicate/colliding target rejection, and ambiguous/missing saved-target fail-closed handling;
- two/three displays, reordered enumeration, primary changes, resolution/scale changes, and stable identity loss;
- repeated connect/disconnect/reconnect events with idempotent window create/destroy and no duplicate role windows;
- Main disconnect while Karaoke is playing: canonical session, time, queue, audio owner remain unchanged;
- Secondary disconnect during Gallery/synchronized mode leaves Main and operator state unchanged;
- Duplicate topology creates no redundant app presentation window; all external displays removed leaves operator active;
- TV still enumerated while powered off is represented as present-but-visibility-unknown;
- follower starts/reconnects from current session/time, pause/resume/seek propagation, bounded drift correction, follower audio muted;
- local Wedding Video follower timeline and gallery lifecycle without mutating karaoke state;
- errors in monitor scan, position, window creation, media loading, and event delivery fail safe and surface operator status.

Mocks can validate application state logic, not Windows events, actual window placement, HDMI signal, or audio/video output.

## 13. Required platform/hardware verification matrix

No Phase 2 physical or runtime test was run in this report. Required rehearsal should record exact OS/build, GPU/driver, Tauri/WebView2 runtime, display model/processor, connection type, Windows topology, primary selection, resolution, scale, and audio endpoint for each run.

| Test group | Cases | Status now |
|---|---|---|
| Windows desktop cold start | laptop only; laptop+Main; laptop+Main+Secondary; >3 if available | Not run for Phase 2 |
| Topology | Extend; Duplicate; PC Screen Only; primary changes | Not run live |
| Hot plug | Main/Secondary connect, disconnect, reconnect; reorder; resolution/scale change | Not run live |
| TV power | power off/on with HDMI retained | Not run; signal/power state may be unknowable to Windows |
| HDMI | physical cable removal/reconnect and signal loss while target persists | Not run |
| LED processor | restart and re-enumeration; repeated cycles | Not run |
| App windows | placement bounds, focus, fullscreen, no duplicates, no operator movement | Not run live |
| Audio | selected device, HDMI output, default switch, unplug/replug, single audible source | Not run live |
| Media | Main/Secondary YouTube follower, local Wedding Video drift, late reconnect, mute | Not run live |
| Hardware scale | actual three-display venue layout/processor arrangement | Not run |

Windows may leave a monitor logically enumerated while its panel is powered off or signal is not visibly presented. The app can report logical availability, not confirmed photons at the venue.

## 14. Known limitations and unresolved risks

1. No Windows hardware runtime verification exists in the Phase 1 evidence.
2. No durable physical monitor identity guarantee; Tauri names/coordinates can change.
3. Current saved-target fallback can pick an unintended monitor.
4. Existing display-loss handler destroys the TV WebView that owns active playback/audio.
5. Local Welcome Video restarts at time zero after remount and has no synchronization channel.
6. Selected output device is not visibly routed to active media elements; Windows default endpoint can change separately.
7. TV power/signal state may not be exposed by Windows, EDID, adapter, or LED processor.
8. Tauri/browser support for multiple simultaneous WebViews and YouTube playback must be tested for GPU/resource load, autoplay restrictions, media decode, and platform restrictions.
9. “Mirror” can mean a Windows clone (same source, no second app window needed) or app-level duplicate output on two independent extended displays. UI and behavior must use precise definitions.
10. The role-selection UI and current Main preference migration need a user-facing policy before release.
11. Current focus recovery can force fullscreen, and window re-placement only checks part of changed bounds; review as part of lifecycle implementation.
12. Exact synchronization tolerance and what to do when one WebView buffers/gets restricted remain product decisions.

## 15. Implementation order recommended

Implement in small, testable slices, preserving current UI and playback business rules:

### Phase 2A — Safe target selection and one Main output

- Change saved target resolution to fail closed on missing/ambiguous IDs; no silent candidate fallback.
- Add safe role resolution and operator-facing unavailable status.
- Make stage-window creation/repositioning idempotent and test repeated event sequences.
- Keep operator window stable and prevent stale target positioning.
- Rehearse single Main LED cold/hot plug on Windows before proceeding.

### Phase 2B — Canonical media/audio owner and Main recovery

- Establish a playback clock/audio owner independent of removable stage windows.
- Test selected output-device routing (or explicitly correct product wording/behavior if unsupported).
- Convert external stage to a muted follower; reconnect from latest canonical position without restarting song/queue.
- Add error and lifecycle-state tests; rehearse Main disconnect during actual YouTube playback and audio.

### Phase 2C — Secondary target and role lifecycle

- Add explicit Secondary selection and default-disabled role.
- Implement synchronized and mirror semantics only after target collision/Clone behavior is defined.
- Give Secondary an independent lifecycle so its failure cannot close/recreate Main.
- Test two- and three-display hardware, repeated processor resets, and audio ownership.

### Phase 2D — Wedding Video and Gallery

- Define media library/source UX, video sync drift tolerance, reconnection timeline, muting, and gallery audio behavior.
- Implement local media timeline sync only after canonical owner and follower lifecycle are stable.
- Add and run full actual Wedding Video synchronization rehearsal.

Do not consider later slices ready based solely on mock tests.

## 16. Final readiness assessment

**Current Phase 2 readiness: NOT EVENT-READY; implementation has not begun in this pass.** The codebase offers useful building blocks (dynamic display scans, one-window singleton, event/debounce scans, playback session IDs, TV state snapshot, YouTube master/follower API), but the stated completion criteria are not met.

Before proceeding to audience-facing multi-display implementation, resolve the documented failover and audio-owner questions and begin with Main target fail-closed selection. Before any wedding/event-day readiness claim, rehearse actual cold plug, all topology modes, main/secondary hot plug, TV/processor restart, audio endpoint behavior, and synchronized Wedding Video on the intended Windows PC and actual venue LED/TV chain.

This report does not assert Windows runtime verification, actual HDMI hot-plug, TV power/signal detection, three-display hardware success, or synchronized video success.
