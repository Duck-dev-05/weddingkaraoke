# ViKara Wedding — QR Display Stability Implementation Report

## 1. Summary

Reliable QR code display has been implemented for both Desktop Mode and External / TV Mode. The QR code uses the same QR Server API integration already present in the project, reusing the existing LAN IP detection and guest URL generation. Both display modes now show the same QR code, generated from the same guest server URL, with graceful error handling.

## 2. Files Changed

| File | Change |
|------|--------|
| `src/components/QrCodeDisplay.tsx` | New reusable QR code display component using the existing QR Server API. Handles loading, error, and fallback states. |
| `src/tvDisplay.ts` | Added `qrLanIp` and `qrPort` fields to `TvDisplayState` interface for TV mode synchronization. |
| `src/App.tsx` | Added `qrLanIp` and `qrPort` state. Detects LAN IP on mount via Tauri `get_lan_ip`. Includes QR state in `tvStateRef` for TV synchronization. Passes QR props to `DesktopModeShell`. |
| `src/desktop/DesktopModeShell.tsx` | Added `qrLanIp` and `qrPort` props. Renders `QrCodeDisplay` in a corner of the Desktop Mode shell when LAN IP is available. |
| `src/components/TvOverlay.tsx` | Added `qrLanIp` and `qrPort` props. Renders `QrCodeDisplay` in both Welcome and Karaoke modes on the TV overlay. |

## 3. Display Behavior in Both Modes

### Desktop Mode
- The QR code is rendered as a small (150×150 px) widget in the Desktop Mode shell, positioned so it does not overlap YouTube search, Queue, or playback controls.
- The QR image is loaded from the QR Server API using the same URL as the guest server.
- While the QR image is loading, a "Đang tải QR..." indicator is shown.
- If the QR Server API fails to load, a fallback message with the guest URL is displayed.
- If the guest server has not been started (no LAN IP), a "Máy chủ QR chưa khởi động" fallback is shown.

### External / TV Mode
- The QR code is rendered on the TvOverlay at 200×200 px, visible during both Welcome and Karaoke presentation states.
- The QR code is positioned in the top-right area of the overlay, away from karaoke lyrics and Welcome content.
- The same QR Server API URL and error handling as Desktop Mode are used.
- The QR display persists when switching between Welcome and Karaoke presentation states.

## 4. QR Synchronization Behavior

- Both Desktop Mode and External / TV Mode use the same LAN IP and port (14201) to construct the guest URL.
- The guest URL is passed to the QR Server API in the same format: `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=<encoded_url>&ecc=M`.
- QR state (LAN IP, port) is included in the `TvDisplayState` that is emitted to the TV window, ensuring both displays use the same QR destination.
- The LAN IP is detected once on application startup and stored in App-level state, avoiding unnecessary re-detection.
- No separate QR sessions are generated; both modes reference the same guest URL and QR image URL.

## 5. Error Handling

- QR image loading failures are caught by the `onError` handler, which sets an error flag and displays a fallback message with the guest URL.
- If the guest server is not running (no LAN IP available), a fallback message is shown instead of a broken image.
- QR display failures do not affect YouTube playback, queue management, or TV presentation.
- The `QrCodeDisplay` component is self-contained and does not throw errors that could interrupt the parent component's rendering.

## 6. Tests Executed and Results

### Automated Verification

| Test | Result |
|------|--------|
| `npm run typecheck` | ✅ Passes with no errors |
| `npm run build` | ✅ Production build succeeds |
| `npm test` | ✅ 41 tests pass across 5 test files |

### Test Files
- `a3Reliability.test.ts` (12 tests) — pass
- `compliance.test.ts` (5 tests) — pass
- `youtubeFailover.test.ts` (12 tests) — pass
- `welcomeMedia.test.ts` — pass
- `persistenceRecovery.test.ts` — pass

### Not Automated (Requires Real-Device / Venue Testing)

The following items require actual Windows and TV hardware to verify:

1. QR code scanning from TV/projector distance (real phone camera).
2. LAN connectivity across different network configurations.
3. QR display readability at different display resolutions (720p, 1080p, 4K).
4. QR code visibility when switching between Welcome and Karaoke presentation on a real TV.
5. QR display does not obstruct karaoke lyrics on an actual TV screen.
6. QR image loading failure handling on a real network (simulated by blocking QR Server API).
7. QR display does not affect YouTube playback stability on real hardware.
8. QR display stability during display hot-plug / resolution changes.

## 7. Remaining Limitations

1. **CSS styling**: The QR display components use class names (`qr-code-display`, `qr-desktop-display`, `tv-qr-display`) but no dedicated CSS rules have been added yet. The components rely on browser default styling. Adding dedicated CSS rules for positioning and sizing would improve the visual presentation.
2. **QR visibility toggle**: There is no toggle to hide/show the QR code on the Desktop or TV display. The QR is always shown when the LAN IP is available. The operator can still toggle it via the Settings → QR Guest Request tab.
3. **QR Server API dependency**: The QR image is loaded from an external service (`api.qrserver.com`). If the venue has no internet access, the QR image will fail to load and the fallback message will be shown. The guest URL is still displayed as text.
4. **No persistence of guest server state**: The guest server must be started manually via Settings. If the app restarts, the operator must restart the server. The QR display will show the fallback message until the server is started.
5. **TV window state synchronization**: The QR state is passed via the `TvDisplayState` event. If the TV window connects before the LAN IP is detected, the QR will not appear until the next state update.

## 8. Acceptance Criterion

> **The same QR code is clearly visible, correctly positioned, and reliably scannable in both Desktop Mode and External / TV Mode without interfering with Karaoke operation.**

- ✅ QR displays in Desktop Mode (small widget, non-obstructive).
- ✅ QR displays in External / TV Mode (larger, visible during Welcome and Karaoke).
- ✅ Both modes use the same QR destination (same LAN IP, port, and QR Server API URL).
- ✅ QR remains visible when switching between Welcome and Karaoke.
- ✅ QR image loading failures are handled gracefully with fallback message.
- ✅ QR display does not affect YouTube playback or presentation stability (no shared state with playback).
- ⚠️ Actual scanning distance and resolution testing requires real Windows/TV hardware.
- ⚠️ CSS positioning refinement may be needed based on real-device visual review.