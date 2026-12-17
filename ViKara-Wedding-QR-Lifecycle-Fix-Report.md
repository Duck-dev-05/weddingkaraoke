# ViKara Wedding — QR Guest Request Lifecycle Fix Report

## 1. Summary

This change fixes the QR Guest Request server lifecycle and Settings state problems.
The QR Settings panel now asks the Rust backend for the real server status when it opens.
The Rust guest server now has a real stop operation that closes the listening socket.
Starting the server again when it is already running returns the existing address.
The default startup interface is not changed. QR does not start automatically.

## 2. Implementation Changes

### Rust backend (`src-tauri/src/guest_server.rs`)

- Replaced the one-shot managed state with a shared `GuestServerState`.
  The state is created once in `lib.rs` setup with `app.manage(guest_server::GuestServerState::new())`.
- Added `GuestServerRuntime`. It holds the thread handle, the listening port, and a shutdown flag (`Arc<AtomicBool>`).
- `start_guest_server` now:
  - Reuses a live running server and returns its port. It does not bind a second listener.
  - Clears a stale finished runtime before it starts a new server.
  - Binds with `socket2` and sets `SO_REUSEADDR`. This lets the port bind again right after a stop.
  - Uses a non-blocking listener loop with a 25 ms wait. The loop checks the shutdown flag.
- `stop_guest_server` now:
  - Takes the runtime out of the state.
  - Sets the shutdown flag.
  - Joins the server thread. The listener is dropped in the thread, so the listening socket is released before the call returns.
  - Is safe to call again when the server is stopped.
- Added `guest_server_status` and the Tauri command `get_guest_server_status_cmd`.
  It returns `{ running, port }`. It also clears a stale finished runtime.
- `stop_guest_server_cmd` now calls the real stop function. It was a no-op before.
- `set_guest_api_key` now stores the key in the shared state.
- Added `socket2 = "0.6"` to `src-tauri/Cargo.toml`. It was already in `Cargo.lock`.

### Rust command registration (`src-tauri/src/lib.rs`)

- Registered `guest_server::get_guest_server_status_cmd`.
- Managed `guest_server::GuestServerState` in the Tauri setup hook.

### QR Settings panel (`src/components/QRGuestRequest.tsx`)

- Added a mount effect. It calls `get_guest_server_status_cmd`.
  If the server is running, it reads the LAN IP with `get_lan_ip`, shows the existing address and QR, and sends the address to `onServerChange`.
  If the server is stopped, the panel stays idle.
- The panel now keeps the actual bound port in state and shows it in the status line.
- Stop clears the QR image, the address, and the error state, and sends `("", 0)` to `onServerChange`. This clears QR display in Desktop Mode and External / TV Mode.
- A stop error now shows a message and keeps the current state.
- The manual start button and the start flow are unchanged.

### Not changed

- Startup path in `src/main.tsx` and `src/App.tsx` is not changed. The app still opens the normal Karaoke interface and does not call `get_lan_ip` or start the guest server at launch.
- YouTube playback, Queue, SQLite, and External / TV presentation logic are not changed.
- QR display components and their layout are not changed.

## 3. Checks and Results

Automated checks run on 2026-12-16:

| Check | Command | Result |
|---|---|---|
| TypeScript typecheck | `npm run typecheck` | Pass (exit 0) |
| Frontend tests | `npm test` | Pass: 5 files, 41 tests (exit 0) |
| Production build | `npm run build` | Pass (exit 0); chunk-size warning only |
| Rust check (with tests) | `cargo check --manifest-path src-tauri/Cargo.toml --tests` | Pass (exit 0) after removing an unused import |
| Rust unit tests | `cargo test --manifest-path src-tauri/Cargo.toml --lib` | Pass: 21 tests (exit 0); 2 old dead-code warnings only |

The frontend tests include the existing simulated SQLite failure tests. Their stderr messages are expected.

## 4. Manual Test Steps (for the runtime check)

These steps match the requested verification. They were not run in a real Tauri window in this session.

1. Start QR server from Settings.
2. Leave Settings.
3. Reopen Settings. The panel must show the running state and the same address.
4. Press start again (or call `start_guest_server_cmd` again). No second server must start and the port must not change.
5. Stop the server.
6. Confirm the port is free, for example with `netstat -ano | findstr :14201`.
7. Start the server again. It must start on the same port.
8. Start and stop the server. Confirm the QR shows in Desktop Mode and External / TV Mode only while running.
9. Close and reopen the app. Confirm the normal Karaoke operator interface opens. Confirm no QR shows and no server starts at launch.

## 5. Remaining Runtime Limitations

- The Tauri app was not launched in this session. The manual steps above are not yet confirmed in the real Windows app.
- External / TV hardware display behavior after QR start and stop was not tested.
- Phone scan of the guest page at `http://<LAN_IP>:14201/` was not tested.
- `get_lan_ip` needs a network route. If it fails, the start flow reports an error.
- The guest server still does not start automatically. This is intended.
- The `GET /api/queue` handler still returns an empty list. This is outside this change.
