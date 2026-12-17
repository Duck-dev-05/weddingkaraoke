# ViKara Wedding — Windows Compatibility

Date: 2026-12-16

## Supported Windows versions

- **Minimum:** 64-bit Windows 10, version 1709 (Fall Creators Update) or newer.
- **Recommended:** 64-bit Windows 11.
- **Windows 10 22H2:** Works technically, but Windows 10 reached end of support on 2025-10-14 and no longer receives normal security updates.
- **Not supported:** Windows 7, Windows 8, Windows 8.1, Windows 10 version 1511, Windows 10 version 1607, and 32-bit Windows.

## Why these limits

- The project uses Tauri 2.13.0. Tauri 2.12 dropped official Windows 7 support, and current Tauri lists Windows 10 and above as supported.
- The application uses Microsoft Edge WebView2 for its UI. Current WebView2 supports Windows 10 version 1709 and newer and Windows 11. Microsoft does not list Windows 10 version 1511 (build 10586) or version 1607 as supported. Microsoft ended WebView2 support for Windows 7 and Windows 8/8.1 in January 2023.
- No project code change can make WebView2 run on an unsupported Windows version. Windows 10 1511 must be upgraded to Windows 10 version 1709 or newer, or to Windows 11, before this app can run.
- At startup, the desktop app checks the actual Windows version before creating a WebView2 window. On a version below Windows 10 1709 (build 16299), it displays a native error with the detected version and upgrade requirement, then exits.
- The project builds 64-bit Windows installers (`nsis` and `msi` targets). No 32-bit or ARM build is configured.

## Runtime requirement

The target PC needs Microsoft Edge WebView2 Runtime:

- It is included by default on Windows 11 and on Windows 10 version 1803 and newer.
- The installer can download WebView2 if it is missing, so the PC needs internet access during installation in that case.

## Current development machine

- OS: Windows 10 Pro, 64-bit.
- Version: 22H2, build 19045.
- Result: `npm run typecheck`, `npx vitest run`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml` all passed on this machine.
- The desktop application was not launched for this check.

## External TV / HDMI

- Extended-display mode needs two active displays that Windows detects as an extended desktop.
- Verify monitor hot-plug, display placement, audio output, and YouTube playback on the actual event PC and TV before the event.
