# ViKara Wedding — Phase 1: Display Detection & Topology Verification Report

Date: 2026-12-16

## Summary

The application has a Windows-specific display enumerator, Tauri monitor enumeration, topology classification, and a Windows message listener with delayed rescans and polling fallback. It is designed to discover the currently available **logical Windows monitors** at startup and rescan after display events. The source supports more than three enumerated monitors; there is no application-level three-display limit.

Phase 1 automated verification passed after a targeted identity and topology-classification correction. This was **not** a physical HDMI hot-plug or multi-monitor hardware test. No live display configuration was measured in this run, so actual one-, two-, and three-monitor runtime behavior remains to be verified on event hardware.

## 1. Existing display detection architecture

### Frontend/Tauri enumeration

`src/externalDisplay.ts` implements `scanDisplays()`:

- Calls Tauri `availableMonitors()` for the current logical monitor list.
- Calls `currentMonitor()` and `primaryMonitor()` to identify the app monitor and Windows primary monitor.
- Invokes Windows commands `get_display_metadata` and `get_display_topology` for native metadata and topology.
- Produces `DisplayInfo` records with monitor ID, resolution, scale factor, primary/app/assigned flags, and optional Windows friendly-name, connection-type, and refresh-rate information.
- Uses a configured monitor ID when it is still among current candidates; otherwise chooses another available monitor.

The settings display count is based on Tauri’s enumerated `availableMonitors()` list. That list represents Windows/Tauri monitor objects, not a count of physical LED panels or LED processor outputs.

### Windows-native metadata and topology

`src-tauri/src/display_events.rs` uses:

- `GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS)` and `QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS)` for active display paths.
- `DisplayConfigGetDeviceInfo` with source and target name requests for Windows device names, monitor friendly names, and output technology.
- `EnumDisplaySettingsW(ENUM_CURRENT_SETTINGS)` for current refresh rate.
- `QueryDisplayConfig(QDC_DATABASE_CURRENT)` to retain Windows’ database topology ID as diagnostic metadata.
- Active source adapter/device IDs to count unique logical display sources.

Display resolution, physical position/bounds, and scale factor come from Tauri `Monitor` objects. The frontend uses the monitor’s physical pixel size/position and `scaleFactor`; the native metadata command does not separately return bounds or scaling.

### Primary and monitor identity

The primary display comes from Tauri `primaryMonitor()`. Current monitor identity is represented by Tauri’s `Monitor.name` (typically a Windows `\\.\\DISPLAYn` name) when available; otherwise it falls back to coordinates. This is useful for distinguishing currently enumerated monitors but is **not a guaranteed persistent physical-device identifier** across docks, driver changes, port changes, or Windows re-enumeration.

A confirmed comparison weakness was fixed in `src/externalDisplay.ts`: when both monitor objects have names, `sameMonitor()` now compares names case-insensitively before falling back to bounds. This avoids treating distinct named monitor objects as the same solely because bounds happen to match. If names are absent, bounds remain a best-effort fallback.

### Topology-change and hot-plug path

During Tauri setup, `display_events::start()` starts a thread with a hidden Win32 window. Its window procedure forwards `WM_DISPLAYCHANGE` and `WM_DEVICECHANGE` as the `vikara-display-changed` Tauri event.

`src/App.tsx`:

- Performs an initial scan on mount (cold detection).
- Listens for `vikara-display-changed`.
- Repeats scans after delays of 0, 300, 900, 2000, and 3500 ms to allow Windows topology transitions to settle.
- Polls every two seconds while the main document is visible as a fallback.
- Rescans after the window regains focus or visibility.
- Builds each scan from fresh monitor objects instead of retaining an enumeration array indefinitely.

A failed scan is caught and logged by the app; a later event, poll, focus, or manual refresh can try again. The Windows queries do not retry `ERROR_INSUFFICIENT_BUFFER` within the same native call sequence; delayed rescans/polling are the existing recovery mechanism.

**Scope note:** existing app behavior consumes detection changes to manage Desktop/External TV Mode and may create, close, or reposition its existing TV window according to current settings. That behavior predates this verification; this phase did not add or redesign presentation behavior.

## 2. Physical monitors vs Windows logical displays

- **Physical monitor:** an actual panel, TV, projector, or monitor connected to the graphics system.
- **Windows logical display/source:** a desktop surface managed by Windows. Tauri enumerates monitor objects for the usable desktop; the native CCD query reports active source-to-target paths.
- **Extend:** independent active logical sources normally produce separate usable desktop areas.
- **Duplicate/clone:** multiple physical targets can be driven from one logical source. A one-source/multiple-active-path topology is classified as duplicate. Physical targets in a clone may be deduplicated into one source record by the metadata function and need not appear as separate Tauri monitor objects.
- **LED processor/wall:** one processor can combine many physical LED cabinets/panels into one Windows display target. Conversely, a processor may expose multiple targets. Windows enumeration cannot infer the count or role of physical panels behind the processor.

Therefore, neither the number of physical LED panels nor the venue’s intended roles can be inferred from the number of Windows logical displays.

## 3. Number-of-display detection results

- Tauri monitor enumeration is dynamically sized; application code does not cap it at three.
- Active Windows logical sources are counted from a `HashSet` of adapter/source identifiers.
- Metadata is deduplicated by source device name, so duplicated physical targets do not necessarily create multiple metadata entries.
- The app can display properties available from the monitor list and native query, but it does not provide a stable hardware serial/EDID identity or infer LED-wall composition.

## 4. Cold detection results

**Source-code verified:** a scan runs when the app component mounts, after the Tauri main window has been created. It queries current OS state rather than relying on displays observed before launch.

| Startup configuration | Source behavior | Runtime result |
|---|---|---|
| One display | Enumerates current Tauri monitor list; queries active paths | Not physically verified in this run |
| Two displays | Enumerates current list; identifies primary/app monitor and other candidate | Not physically verified in this run |
| Three displays | Enumerates all returned monitor objects; no code limit at three | Simulated by frontend test; not physically verified |
| More than three | Dynamic vector/list; no code limit at three | Not tested on hardware |
| TV connected before launch | Initial scan sees current OS monitor state if Windows exposes it | Not physically verified |
| Extend | Active-source topology is classified as extend when there are 2+ independent sources | Classifier unit-tested; not runtime-verified |
| Duplicate | Multiple active paths to one source are classified as duplicate | Classifier unit-tested; not runtime-verified |
| PC Screen Only | Single internal source classifies as pc-screen-only | Classifier unit-tested; not runtime-verified |

The frontend’s three-monitor automated case verifies that three mocked monitor objects are enumerated and that the selected primary/app/target monitor is found by name even if the returned list is reordered. It does not exercise Windows APIs or hardware.

## 5. Hot-plug and topology-change results

**Source-code verified:** the hidden Win32 listener handles `WM_DISPLAYCHANGE` and `WM_DEVICECHANGE`; the frontend schedules settling rescans, polls while visible, and rescans after focus/visibility restoration. This provides event-driven detection plus a fallback rather than relying exclusively on an event.

**Automated-test verified:** mocked display scans verify a three-monitor list, reordered enumeration, distinct names with equal bounds, and single/duplicate topology classification. Rust unit tests verify active-path classification for no paths, one internal source, one external source, multiple paths from one source, and multiple independent sources.

**Not runtime/hardware verified:** connect/disconnect/reconnect of Display 2 or Display 3, topology changes using Win+P, primary changes, resolution changes, scale changes, and stale-reference behavior while native Windows display state is changing. Those scenarios require a running app with the relevant Windows display setup. The event/poll design indicates support, but source inspection and mocked tests do not prove Windows will deliver every event under every driver/adapter combination.

## 6. Three-display scenario results

- The frontend code can enumerate and present three or more Tauri monitor objects; it does not reserve Display 2 or Display 3 by array position.
- Primary/app/target flags are determined from monitor identity and current selection rather than fixed array slots.
- The selected target remains a **current scan result**, not a promise that `DISPLAY2` always means the venue’s main LED.
- The automated test verifies all three mocked monitor objects and confirms the configured target remains `DISPLAY3` after enumeration order changes.
- Disconnecting one real display while two others remain, preserving the identity of the remaining devices, was not tested on hardware. Windows `DISPLAYn` names are best-effort identifiers, not persistent physical identity guarantees.
- No secondary-display role selection, synchronized playback, gallery, mirroring behavior, or Display 3 presentation feature was implemented in this phase.

## 7. Confirmed issue and fix

### Active vs saved topology could disagree

The existing native implementation obtained an ID with `QDC_DATABASE_CURRENT` but also queried `QDC_ONLY_ACTIVE_PATHS`. Before the fix, the saved/database topology ID could override the classification derived from the current active paths. Microsoft documents `QDC_DATABASE_CURRENT` as the active paths defined in the CCD persistence database, while `QDC_ONLY_ACTIVE_PATHS` returns currently active paths; temporary modes can differ from persistence data.

**Fix:** topology classification now uses active path count, unique active source count, and internal/external target classification. The database topology ID remains available as raw diagnostic metadata but no longer overrides current active-path classification. This is specifically intended to avoid stale saved-topology data misclassifying a live configuration transition.

### Monitor object identity depended only on bounds

**Fix:** when both Tauri monitor objects have a name, equality now uses case-insensitive names first; bounds are retained as fallback where a name is missing. This comparison change is covered by a regression test with two names sharing identical bounds.

No additional display management, windows, or presentation behavior was added.

## 8. Automated test results

Verified on the project’s current Windows development environment:

- `npm run typecheck` — passed.
- `npx vitest run` — **7 test files, 50 tests passed**, including new `src/__tests__/displayDetection.test.ts` cases.
- `npm run build` — passed. Existing bundle-size and ineffective dynamic-import warnings remain; they are unrelated to display detection.
- `cargo test --manifest-path src-tauri/Cargo.toml` — **41 tests passed**, including five display-topology classification tests.

Automated tests exercise pure classification and mocked frontend monitor data. They do not call the live Windows display configuration APIs.

## 9. Windows runtime and hardware limitations

- **Source-code verified:** Yes — Windows/Tauri API usage and event/rescan paths inspected.
- **Automated-test verified:** Yes — mock enumeration, identity/ordering behavior, and pure topology classification passed.
- **Windows application runtime verified:** No — the desktop app was not launched for this phase.
- **Live Windows display API results captured:** No.
- **Actual HDMI/DisplayPort hot-plug verified:** No.
- **Three-monitor hardware verified:** No.
- **Physical LED processor/panel topology verified:** No.

The Rust test suite ran on the project’s current Windows development environment, but its display tests are pure unit tests; this does not constitute a live monitor-runtime test. The app’s current settings UI displays friendly name, output type, refresh rate, resolution, scaling, and primary/app status when Windows/Tauri returns those fields. Some metadata may be unavailable for a given driver, display, adapter, or virtual output.

## 10. Readiness assessment for Phase 2

**Detection architecture: suitable for proceeding to a separately specified Phase 2 after live Windows verification, with identity limitations documented.** Current code provides dynamic monitor enumeration, primary/app monitor identification, useful display properties, active topology classification, Win32 change notifications, settling rescans, and polling fallback. Phase 1 tests cover the enumerator’s frontend decisions and topology classifier without implementing presentation roles.

Before relying on it at an event, validate cold startup and hot-plug on the actual PC/TV/LED processor, including Extend, Duplicate, PC Screen Only, primary changes, and resolution/scaling changes. Confirm how that hardware exposes the processor outputs as Windows logical displays. Treat monitor names as current-session hints rather than durable venue-device IDs.

No Phase 2 presentation behavior has been implemented. A separate specification is still required for main/secondary LED selection, Display 3 roles, Wedding Gallery, synchronized wedding video, audio ownership, and recovery behavior.

## References

- Microsoft, [`QueryDisplayConfig` function](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-querydisplayconfig) — active paths vs CCD database paths.
- Tauri JavaScript API, [`Monitor` interface](https://tauri.app/reference/javascript/api/namespacewindow/#monitor) — monitor name, physical size/position, and scale factor.
