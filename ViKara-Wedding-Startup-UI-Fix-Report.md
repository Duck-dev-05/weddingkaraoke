# ViKara Wedding — Startup UI Fix Report

## 1. Root Cause

The application has no router and no startup redirect to QR. `src/main.tsx` mounts `<App />` unless the URL has `display=tv`, `App.tsx` starts with `view = "karaoke"`, and `DesktopModeShell` starts on the `stage` page. The external TV window is only created on demand by `create_tv_window`.

The startup change came from the previous QR Display work:

- `App.tsx` called the Tauri command `get_lan_ip` automatically on mount and set `qrLanIp`.
- `DesktopModeShell.tsx` rendered `QrCodeDisplay` whenever `qrLanIp` was set, without the QR Guest Request feature being enabled.
- `TvOverlay.tsx` rendered `QrCodeDisplay` under the same condition.

Because `get_lan_ip` returns the LAN IP on every Tauri start, the main startup shell (and TV overlay) showed a QR block automatically even though the guest server was not started. The QR display was also inserted as a direct flex child of `.dsk-shell` with no CSS, so it took layout space from the main workspace. This changed the default startup interface.

## 2. Files Modified

| File | Change |
|------|--------|
| `src/App.tsx` | Removed the automatic `get_lan_ip` startup effect and the unused `invoke` import. QR state now starts empty and is set only through `handleQrServerChange`. Added `qrLanIp` and `qrPort` to the TV state sync effect dependencies. Passed `onQrServerChange` to the desktop shell and settings view. |
| `src/components/QRGuestRequest.tsx` | Added an optional `onServerChange(lanIp, port)` callback. It fires with the server address on start and with `("", 0)` on stop. |
| `src/views/SettingsView.tsx` | Added `onQrServerChange` prop and forwarded it to `QRGuestRequest`. |
| `src/desktop/DesktopModeShell.tsx` | Added `onQrServerChange` prop and forwarded it to `DesktopSettingsPage`. QR display remains gated by `qrLanIp`. |
| `src/desktop/DesktopSettingsPage.tsx` | Added the existing `QRGuestRequest` panel to the System section so QR can be started manually in Desktop Mode. |
| `src/styles/desktop.css` | Added fixed-position styling for `.qr-desktop-display` so the QR overlay does not affect the main workspace layout. |
| `src/styles/tv.css` | Added positioning and sizing for `.tv-qr-display` on the TV overlay. |

## 3. Startup Behavior Before and After

### Before

1. App opened `DesktopModeShell` on the Karaoke stage page.
2. `get_lan_ip` ran automatically on startup.
3. A QR code block appeared in the main shell (and on the TV overlay) even though the guest server had never been started.
4. The unstyled QR block was a flex child of the shell and took vertical space from the main workspace.
5. In Desktop Mode there was no QR settings panel to start the guest server.

### After

1. App opens the same intended operator interface: `DesktopModeShell`, Karaoke stage page, with the normal navigation and layout.
2. No QR initialization runs at startup. No `get_lan_ip` call, no QR server start, and no extra window are triggered.
3. QR state starts empty, so no QR block renders in Desktop Mode or on the TV overlay at cold start.
4. The operator can open Settings and start the QR guest server manually. When started, the same QR URL and image are shared by Desktop Mode and the TV overlay. When stopped, the QR display clears.
5. Guest page remains served by the Rust guest server at `http://<LAN_IP>:14201/` when the server is started.
6. External / TV Mode uses the same display detection, window lifecycle, and state events as before. QR state is added to the TV state event so the TV overlay updates when QR is enabled.

## 4. Regression Tests

Automated checks executed:

| Check | Command | Result |
|-------|---------|--------|
| TypeScript typecheck | `npm run typecheck` | Pass (exit 0) |
| Vitest tests | `npm test` | Pass — 5 files, 41 tests, exit 0 |
| Production build | `npm run build` | Pass (exit 0) |

Existing tests cover playback/reliability/compliance/welcome media/persistence and still pass. No new automated test was added for startup routing because the project has no routing layer or component test harness.

Not verified in this environment:

- Cold-start and restart of the real Windows/Tauri application (the app was not launched).
- Manual navigation to Settings → QR in the running app.
- Guest page access from a phone on the LAN.
- External / TV Mode on real hardware.

These require actual Windows and TV testing.

## 5. Remaining Limitations

- The QR Guest Request feature is still an opt-in flow: the operator must open Settings and press "Khởi động máy chủ QR" each app session. The Rust server is not auto-started and its stop command is a no-op.
- The QR settings panel now appears in Desktop Mode System settings and in the external-mode Settings view. Styling for the existing `.qr-guest-request` panel classes was pre-existing and was not redesigned.
- If the operator leaves the QR settings panel while the server is running, the server keeps running and the QR overlay stays visible in Desktop Mode and on the TV; the callback state lives in `App.tsx`.
- Re-opening the QR settings panel resets its local status to idle even if the server is still bound to port 14201. Starting it again can fail with a bind error until the app restarts.

## 6. Acceptance Criterion

> Launching ViKara Wedding must always open the intended original operator interface. QR remains an optional integrated feature and never replaces the application's default startup experience.

- QR is no longer initialized or displayed at startup.
- The default startup path remains `App` → `DesktopModeShell` → Karaoke stage.
- QR is started only by a manual operator action in Settings, after which the same QR is shown in Desktop Mode and External / TV Mode.
- Typecheck, tests, and production build pass.
