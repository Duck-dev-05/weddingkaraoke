# ViKara Wedding — Historical Phase 1: Core Stabilization Audit Report

> **Historical snapshot (2026-12-14):** This audit reflects an earlier product scope. Guest Portal/QR, Wishes, and Karaoke Registration findings are preserved as history, not current requirements or planned work. See the root [README](../README.md) and [ROADMAP](../ROADMAP.md) for retained scope.

- **Audit Date:** 2026-12-14
- **Phase:** 1 — Core Stabilization
- **Audit Mode:** Read-Only Technical & Business-Logic Audit (no source files, configs, migrations, or existing docs modified)
- **Overall Verdict:** **`INCOMPLETE`** — **Do NOT proceed to Phase 2 until all Phase 1 blockers are resolved and verified.**

---

## A. Executive Summary

**Phase 1 Status: `INCOMPLETE`**

While ViKara Wedding has a clean 5-destination Sidebar shell (`Kho bài hát`, `Hàng chờ`, `Lời chúc`, `Đăng Ký Karaoke`, `Cài đặt`), working YouTube Karaoke search/playback with quota caching, an embedded Rust LAN HTTP Guest Portal, multi-monitor HDMI hot-plug support, and a consolidated SQLite schema (`001_init.sql`), **Phase 1 — Core Stabilization is NOT complete**.

Direct inspection of the actual frontend, Rust backend, and SQLite layer uncovered **4 CRITICAL**, **6 HIGH**, **5 MEDIUM**, and **2 LOW** findings—several of which contradict claims marked `Done` in `docs/PROJECT_AUDIT_AND_IMPROVEMENTS.md`:

1. **Active Karaoke Playback Is Destroyed by Wish Presentation (`F-01`, CRITICAL):** Presenting a Guest Wish on TV unmounts `<YouTubeStagePlayer>` immediately, killing audio/video mid-song and restarting from `00:00` when dismissed.
2. **SQLite Transaction & Data-Loss Hazards (`F-02`, CRITICAL & `F-05`, HIGH):** Unserialized concurrent SQLite transactions across `db.ts`, silent error swallowing in `saveSnapshot()`, stale snapshot overwrites of atomic registration approvals, non-transactional `resetWeddingEventData()` that fails to clear `room_identity` (resurrecting old Room Codes after restart), no `PRAGMA foreign_keys = ON`, and a startup fallback that **wipes SQLite** if `initializeDatabase()` encounters a transient read error.
3. **Guest Wish Origin Enforcement Is Broken (`F-03`, CRITICAL):** Both `App.tsx` (`found.origin && found.origin !== "guest-qr"`) and `db.ts` (`row.origin === "guest-qr" ? "guest-qr" : "guest-qr"`) allow non-Guest-QR or missing-origin wishes to pass as `"guest-qr"` and be presented on TV.
4. **Guest QR Reliability & Security Gaps (`F-04`, CRITICAL & `F-08`, HIGH):** The Rust HTTP server returns `200 OK` before frontend/SQLite persistence (losing submissions on startup/restart or DB error), `POST /api/wish` has zero rate-limiting/dedup/sanitization/length caps, `handle_connection` uses a single `TcpStream::read()` (prone to intermittent `400 Bad Request` on real mobile browsers when TCP splits headers and body), and `sessionId` allows rate-limit bypass.
5. **Automated Verification Not Executed (`F-11`, MEDIUM):** Execution of `npx tsc --noEmit`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml` was denied by tool permissions during this audit; additionally, the repo has no frontend test runner, linter, DB tests, or cross-window sync tests.

---

## B. Findings by Severity

### CRITICAL Findings

#### F-01 — Presenting a Guest Wish on TV Destroys Active YouTube Karaoke Playback
- **Severity:** `CRITICAL`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** External TV Display / Guest Wish Presentation
- **File & Symbol:** `src/components/TvOverlay.tsx` (`TvOverlay`, lines 454–456, 513–571); `src/App.tsx` (`presentWishOnTv`, lines 1632–1655)
- **Evidence:**
  - `TvOverlay.tsx:454`: `const mode: TvMode = presentedWish ? "wish" : song ? "karaoke" : "welcome";`
  - `TvOverlay.tsx:455–456`: `const isYouTubeKaraoke = mode === "karaoke" && Boolean(song?.youtubeVideoId);`
  - `TvOverlay.tsx:513`: `{isYouTubeKaraoke && song?.youtubeVideoId ? (<YouTubeStagePlayer ... />) : (...)}`
  - When a YouTube Karaoke song is playing and the operator clicks **"Chiếu lên TV"** on an approved wish, `mode` switches to `"wish"`, unmounting `<YouTubeStagePlayer>` and immediately terminating audio/video. When the wish is dismissed, `<YouTubeStagePlayer>` remounts from `00:00` (`YouTubeStagePlayer.tsx:328`).
- **Business Impact:** Cuts off a wedding guest mid-song on the main stage speakers and TV, causing severe live-event disruption. Directly violates Workflow 4 (#8) and Workflow 5 (#7).
- **Recommended Resolution:** Keep `<YouTubeStagePlayer>` mounted (or block full-screen wish takeover while a song is actively playing and render a non-destructive lower-third/overlay banner instead, or explicitly require pausing/confirming before replacing stage video) so TV wish presentation never unexpectedly interrupts or resets active audio playback.

#### F-02 — Unserialized SQLite Transactions, Silent Write Failures, Stale Snapshot Overwrites & Incomplete Event Reset
- **Severity:** `CRITICAL`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** SQLite Persistence (`src/db.ts`, `src/App.tsx`, `src-tauri/migrations/001_init.sql`)
- **File & Symbol:** `src/db.ts` (`saveSnapshot` L507–675, `resetWeddingEventData` L677–699, `approveMusicRequestInDb` L902–1017, `getDb` L35–55); `src/App.tsx` (L309–332, L1562–1579)
- **Evidence:**
  1. **Concurrent transaction collisions:** `db.ts` has no JS write-serialization queue. `saveSnapshot` (`BEGIN TRANSACTION`), `saveWeddingIdentity`, `saveRoomIdentity`, `insertMusicRequestToDb`, `approveMusicRequestInDb`, `cancelMusicRequestInDb`, and `transitionRegistrationByQueueEntryInDb` (`BEGIN IMMEDIATE`) can interleave on the shared `tauri-plugin-sql` connection, causing `cannot start a transaction within a transaction` / `SQLITE_BUSY`.
  2. **Silent `saveSnapshot` failure:** `saveSnapshot` catches all errors and returns `void` (`db.ts:671–674`). UI handlers (`addToQueue`, `approveWish`, `rejectWish`, `removeQueue`, `handleResetWeddingEvent`) show success toasts immediately before the 350ms debounced snapshot even runs.
  3. **Stale snapshot overwrites atomic queue writes:** `saveSnapshot` runs `DELETE FROM queue_entries` (`db.ts:516`) and re-inserts from React state. If a debounced snapshot executes with pre-approval `queue` state right after `approveMusicRequestInDb` commits, it deletes the newly approved queue entry while `music_requests` remains `APPROVED`.
  4. **Non-transactional `resetWeddingEventData` & Room Code resurrection:** `db.ts:677–699` runs 7 separate statements without `BEGIN`/`COMMIT` and **never clears `room_identity`**. On next restart, `readSnapshot` (`db.ts:412`) reads `roomIdentityRows[0]?.room_code`, resurrecting the previous wedding's Room Code.
  5. **Foreign keys not enforced:** `PRAGMA foreign_keys = ON` is never executed in `db.ts`, so `REFERENCES` constraints in `001_init.sql` are inactive at runtime.
- **Business Impact:** Silent data loss on crash/power loss, orphaned `APPROVED` registrations missing from the queue, and old wedding Room Codes leaking into new events.
- **Recommended Resolution:** Serialize all SQLite write transactions through a single async mutex/queue in `db.ts`, enable `PRAGMA foreign_keys = ON` on connection open, replace destructive full-table `saveSnapshot` deletes with targeted transactional writes (or exclude `queue_entries` when mutated atomically), wrap `resetWeddingEventData` in `BEGIN IMMEDIATE ... COMMIT` and clear `room_identity`, and propagate DB write failures to the UI.

#### F-03 — Broken Guest Wish `origin` Enforcement & Unconditional DB Coercion
- **Severity:** `CRITICAL`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** Guest Wishes / TV Presentation Access Control / SQLite Persistence
- **File & Symbol:** `src/App.tsx` (`presentedWish` L350, `presentWishOnTv` L1641); `src/db.ts` (`readSnapshot` L406, `saveSnapshot` L567); `src-tauri/migrations/001_init.sql` (L50)
- **Evidence:**
  - `src/App.tsx:350` & `:1641`: `if (found.origin && found.origin !== "guest-qr") return null;` — any wish with `origin: undefined` passes the check and can be presented on TV.
  - `src/db.ts:406`: `origin: row.origin === "guest-qr" ? "guest-qr" : "guest-qr"` — unconditionally coerces every database row to `"guest-qr"` regardless of its stored value.
  - `src/db.ts:567`: `wish.origin ?? "guest-qr"` — defaults missing origin to `"guest-qr"` on save.
  - `001_init.sql:50`: `origin TEXT NOT NULL DEFAULT 'guest-qr'` has no `CHECK` constraint restricting valid origins.
- **Business Impact:** Non-Guest-QR or imported/malformed wishes can bypass the Guest QR-only TV presentation restriction. Directly violates Workflow 4 (#6, #7).
- **Recommended Resolution:** Enforce strict equality `wish.origin !== "guest-qr"` in `App.tsx`, preserve the actual stored `origin` in `db.ts` (never coerce unknown origins to `"guest-qr"`), validate `origin` and `status` in `parseWeddingBackupJson`, and constrain `wishes.origin` in SQLite.

#### F-04 — Fire-and-Forget Guest QR Submissions (`200 OK` Before Persistence) & Unprotected `/api/wish` Endpoint
- **Severity:** `CRITICAL`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** LAN Guest QR Portal (`src-tauri/src/guest_portal.rs`)
- **File & Symbol:** `src-tauri/src/guest_portal.rs` (`handle_connection` L454–519, `handle_song_request` L860–877); `src/App.tsx` (L458–555)
- **Evidence:**
  - Both `POST /api/wish` (L502–518) and `POST /api/request` (L860–877) call `emit_to_main(...)` (ignoring errors and listener readiness) and immediately respond `HTTP 200 OK` to the guest.
  - If the main webview is restarting, still hydrating, or `insertMusicRequestToDb` / `saveSnapshot` fails, the guest sees a success confirmation while their wish or registration is silently lost (and dedup blocks retry for 120s).
  - `POST /api/wish` (L454–519) performs **no rate limiting, no duplicate detection, no text sanitization, and no max-length check** (only checks `guest.is_empty() || message.is_empty()`).
- **Business Impact:** Guests lose registrations/wishes during reloads or DB errors while believing they succeeded; a single phone on venue Wi-Fi can flood the operator console with unbounded wish payloads.
- **Recommended Resolution:** Persist incoming Guest QR wishes and registrations directly in Rust (or via acknowledged IPC) before returning `200 OK`, and add sanitization, length caps (`guest <= 60`, `table <= 30`, `message <= 280`), duplicate prevention, and sliding-window rate limiting to `POST /api/wish`.

---

### HIGH Findings

#### F-05 — Transient SQLite Read Error on Startup Can Wipe Existing Database With Stale `localStorage`
- **Severity:** `HIGH`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** Persistence / Startup Recovery
- **File & Symbol:** `src/db.ts` (`initializeDatabase` L701–712); `src/App.tsx` (L256–299)
- **Evidence:**
  - `initializeDatabase()` returns `null` both when the DB is genuinely empty (`readSnapshot` returns `null`) AND when `readSnapshot` throws an exception (`db.ts:708–711`).
  - `App.tsx:281–299` treats any `null` return as a brand-new database and immediately calls `saveSnapshot(...)` with whatever is in `localStorage`—executing `DELETE FROM wishes; DELETE FROM queue_entries; DELETE FROM history;`.
- **Business Impact:** A single transient SQLite lock or read error on startup can wipe persisted wedding wishes, queue, and history.
- **Recommended Resolution:** Return a discriminated result (`{ status: "ok", snapshot } | { status: "empty" } | { status: "error", error }`) from `initializeDatabase()`. Never execute `saveSnapshot()` when `status === "error"`; instead surface a visible recovery banner and retry option.

#### F-06 — Operator-Originated Registrations ("Đăng ký hộ khách") Are Not Distinguished From Guest QR Registrations
- **Severity:** `HIGH`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** Đăng Ký Karaoke / Data Model / Persistence
- **File & Symbol:** `src/types.ts` (L77–101), `src-tauri/migrations/001_init.sql` (L90–117), `src/App.tsx` (L1333–1365), `src/services/musicRequestsService.ts` (L651, L670)
- **Evidence:**
  - `MusicRequest` and `music_requests` lack a dedicated `source` / `origin` field (`"guest-qr"` vs `"operator-behalf"`).
  - `musicRequestsService.ts:651` and `:670` hardcode `note: "Đăng Ký Karaoke · Khách gửi qua QR"` on approval even for operator-originated registrations.
  - `KaraokeRegistrationView.tsx` never displays registration origin/source, and `App.tsx:1349` uses `clientKey: operator-behalf:${table}` which subjects operator entries to guest-style dedup.
- **Business Impact:** Violates Workflow 3 (#4, #7) and Audit C ("Registration status and source"); operators cannot audit whether an entry came from Guest QR or desk registration.
- **Recommended Resolution:** Add an explicit `origin` / `source` field (`"guest-qr" | "operator"`) to `MusicRequest` and `music_requests` (via a backward-compatible migration), display a clear source badge in `Đăng Ký Karaoke`, and set `QueueEntry.note` accurately based on source.

#### F-07 — External TV Reconnect / Open Restarts Active Song From `00:00` + Circular 500ms Full-State IPC Loop + Missing `TV_ENDED_EVENT` Idempotency
- **Severity:** `HIGH`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** Karaoke Playback & External TV Sync
- **File & Symbol:** `src/components/YouTubeStagePlayer.tsx` (L232–243, L327–333), `src/App.tsx` (L732–755, L1060–1088, L1098–1108, L1664–1686)
- **Evidence:**
  1. **Mid-song reconnect restarts at `00:00`:** `TvOverlay.tsx:516` mounts `<YouTubeStagePlayer isMaster ... />` without passing current `time` as initial seek; `YouTubeStagePlayer.tsx:232` only seeks on mount when `!isMaster`. Reconnecting HDMI or opening TV mid-song restarts playback at `00:00` and overwrites `App.tsx`'s `time` via `TV_PROGRESS_EVENT`.
  2. **500ms circular IPC broadcast:** `App.tsx:1060–1088` has `time` in its `useEffect` dependency array and emits the full `TvDisplayState` (including `queue`, `couple.logoUrl` up to 1.5MB base64, etc.) to `tv-display` on every `TV_PROGRESS_EVENT` tick (twice per second).
  3. **No `TV_ENDED_EVENT` idempotency:** `handleYouTubeEnded` (`App.tsx:732–755`) does not guard against duplicate end events for the same `song.id` / `queueEntryId`, risking double history entries or skipping the next song.
  4. **Inconsistent non-YouTube song end (`App.tsx:1098–1108`):** When `autoNext === false`, local timer end clears `currentSong` without recording history or marking the registration `COMPLETED`.
- **Business Impact:** HDMI hiccup mid-song restarts the guest's performance from the beginning; heavy base64 logo payloads cause continuous IPC overhead; duplicate end events can skip queued singers.
- **Recommended Resolution:** Pass initial playback `startTime` when mounting `<YouTubeStagePlayer>` on TV reconnect, remove `time` from the `TV_STATE_EVENT` broadcast effect (use `seekRequest` for explicit seeks and send static/heavy assets like `logoUrl` separately or only on change), and guard `handleYouTubeEnded` with a per-playback-instance ID.

#### F-08 — Rust HTTP Server Single-`read()` Parsing Bug, Missing Origin/Host Verification, Bypassable Rate Limit & Unbounded Thread Spawning
- **Severity:** `HIGH`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** LAN Guest QR Portal (`src-tauri/src/guest_portal.rs`)
- **File & Symbol:** `src-tauri/src/guest_portal.rs` (`start_internal` L188–198, `stop` L125–127, `handle_connection` L395–428, `handle_song_request` L761–767)
- **Evidence:**
  1. **Single `TcpStream::read()` (L403–407):** Reads only one TCP chunk without looping until `Content-Length` bytes of body are received. Mobile browsers (iOS Safari / Android Chrome) frequently split HTTP headers and JSON body across two TCP packets, causing intermittent `400 Bad Request` failures on real phones.
  2. **No `Origin` / `Host` verification:** Neither `POST /api/wish` nor `POST /api/request` checks `Origin` or `Host` headers against the LAN server address.
  3. **Bypassable rate limit (L761–762):** `client_key` trusts client-supplied `sessionId` (`sess:{session_id}`) instead of enforcing a per-IP ceiling alongside session dedup.
  4. **Unbounded `thread::spawn` per TCP connection (L194)** and blocking `listener.incoming()` that ignores `shutdown` until another connection arrives (L125–127, L188).
- **Business Impact:** Real guests on iPhones/Androids experience random "Dữ liệu không hợp lệ" submission errors over venue Wi-Fi; a misbehaving client can bypass rate limits or spawn excessive threads.
- **Recommended Resolution:** Implement proper HTTP `Content-Length` body reading (up to a safe max body limit, e.g., 16KB), validate `Origin`/`Host` headers on POST endpoints, enforce per-IP rate limiting in addition to session dedup, cap concurrent worker threads (or use a bounded pool), and set non-blocking/self-connect wakeup on `stop()`.

#### F-09 — Direct `playSongNow` Orphans Linked `APPROVED` Registrations in `Đăng Ký Karaoke`
- **Severity:** `HIGH`
- **Blocks Phase 1:** **Yes**
- **Affected Module:** Hàng chờ / Đăng Ký Karaoke Lifecycle Consistency
- **File & Symbol:** `src/App.tsx` (`playSongNow` L1423–1446)
- **Evidence:**
  - `src/App.tsx:1437`: `setQueue((current) => current.filter((item) => item.song.id !== song.id));`
  - If Song X was in the queue from an approved guest registration (`status: "APPROVED"`, `queueEntryId: "queue-req-..."`) and the operator clicks Song X directly in `Kho bài hát`, `playSongNow` strips it from `queue` and sets `currentQueueEntryId(null)` without calling `syncRegistrationLifecycle`. The registration remains stuck in `APPROVED` forever even though its queue entry is gone.
- **Business Impact:** Registration table shows a guest's song as "Đã duyệt" when it is no longer queued or already being sung by someone else.
- **Recommended Resolution:** Before filtering `queue` in `playSongNow`, inspect any removed `QueueEntry` and either transition its linked registration to `CANCELLED` (with clear reason) or bind `currentQueueEntryId` / `PLAYING` if intended.

#### F-10 — Event Backup/Restore Omits `musicRequests` and Lacks Payload Validation
- **Severity:** `HIGH`
- **Blocks Phase 1:** **No (Recommended before Phase 1 close, or clearly scoped)** — *Blocks Audit C backup/restore relational integrity requirement.*
- **Affected Module:** Keepsake Export / Event Backup & Restore
- **File & Symbol:** `src/utils/keepsakeExport.ts` (`WeddingBackupPayload` L10–19, `parseWeddingBackupJson` L86–105); `src/App.tsx` (`handleExportBackupJson` / `handleImportBackupJson` L1524–1560)
- **Evidence:**
  - `WeddingBackupPayload` excludes `musicRequests`. Restoring a backup replaces `queue` without restoring or reconciling `music_requests`, leaving stale `queue_entry_id` pointers in SQLite.
  - `parseWeddingBackupJson` performs minimal validation (accepts malformed `queue`/`wishes` items without checking `Wish.origin` or `Wish.status`).
- **Business Impact:** Restoring a backup mid-event or on a spare laptop loses all guest Karaoke registrations and leaves broken queue-to-registration links.
- **Recommended Resolution:** Include `musicRequests` in `WeddingBackupPayload` (bump `version` with backward-compatible v1 reader), validate all restored records, and persist restored `musicRequests` + `room_identity` atomically in SQLite.

---

### MEDIUM Findings

#### F-11 — Missing Frontend Automated Verification, Linting & Unverified Build/Test Execution
- **Severity:** `MEDIUM`
- **Blocks Phase 1:** **Yes (Verification gate)**
- **Affected Module:** Tooling & QA (`package.json`, `src-tauri/Cargo.toml`)
- **Evidence:**
  - `package.json` defines only `dev`, `build`, `preview`, `tauri` — no `lint`, no `test`, no unit/integration/DB/cross-window tests.
  - Rust has 11 unit tests (`guest_portal.rs`: 6, `welcome_media.rs`: 5), none for `display_events.rs` or `lib.rs`.
  - During this audit, running `npx tsc --noEmit`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml` was denied by tool permission checks, so compile/test status is **`NOT VERIFIED`**.
- **Business Impact:** Regressions in moderation, SQLite transactions, and TypeScript types can ship undetected.
- **Recommended Resolution:** Run and verify `npx tsc --noEmit`, `npm run build`, and `cargo test` in CI/local verification, and add minimal unit tests for `musicRequestsService.ts`, `db.ts`, `utils.ts`, and `keepsakeExport.ts`.

#### F-12 — Interactive Settings & Hotkeys That Have No Engine Effect in Current YouTube-Only Mode
- **Severity:** `MEDIUM`
- **Blocks Phase 1:** **No (UX honesty & clarity)**
- **Affected Module:** Cài đặt (`src/views/SettingsView.tsx`), Hotkeys (`src/hooks/useOperatorHotkeys.ts`)
- **File & Symbol:** `src/views/SettingsView.tsx` (L783–807, L874–890, L1031–1093, L1157–1181, L1430–1433); `src/App.tsx` (L116, L1727–1729)
- **Evidence:**
  - `inputDevice` ("Micro đầu vào") is persisted to SQLite but never read by any audio engine.
  - `micVolume`, `crossfade`, `vocalOffByDefault` remain interactive sliders/toggles despite zero local playback engine (`SONGS` is `[]`).
  - `showLyrics`, `lyricSize`, `keepPitch`, and `Shift + ↑/↓` pitch hotkeys have **no effect** during YouTube Karaoke (`!isYouTubeKaraoke` at `TvOverlay.tsx:468`), yet are presented as active controls without a "Future / Local-only" disabled state.
  - Settings header claims `"Đã lưu tự động"` (`SettingsView.tsx:450`) while the Wedding Identity form requires an explicit `"Lưu thông tin tiệc cưới"` submit.
- **Business Impact:** Operators waste time adjusting microphone, pitch, or lyric size settings during a live wedding expecting them to affect YouTube Karaoke.
- **Recommended Resolution:** Visually mark or disable future/local-only controls (`inputDevice`, `micVolume`, `crossfade`, `vocalOffByDefault`, `keepPitch`, `showLyrics`, `lyricSize`, pitch hotkeys) with a clear "Sắp ra mắt (nguồn cục bộ)" badge, and clarify auto-save vs. manual save on the Wedding Identity card.

#### F-13 — YouTube Direct URL Fallback Accepts Invalid/Private Video IDs & Unverified Auto-Binding on Guest QR
- **Severity:** `MEDIUM`
- **Blocks Phase 1:** **No (Reliability risk)**
- **Affected Module:** Kho bài hát / Đăng Ký Karaoke / YouTube Integration
- **File & Symbol:** `src/youtube.ts` (`resolveDirectYouTubeSong` L163–191); `src/App.tsx` (L508–542)
- **Evidence:**
  - `resolveDirectYouTubeSong` catches oEmbed errors (including HTTP 404/401 for deleted/private videos) and still returns a synthetic playable `Song` object.
  - Incoming Guest QR requests trigger a silent background `searchYouTubeSongs` (`App.tsx:508–542`) that auto-binds `found.songs[0]` as `VALID` without checking relevance or embeddability—potentially binding a wrong song or cover and marking it "Sẵn sàng phát" before the operator inspects it.
- **Business Impact:** Operators may approve a guest registration believing it was verified, only to play the wrong video or hit an unavailable/non-embeddable error on stage.
- **Recommended Resolution:** Surface an explicit warning when oEmbed returns non-200 for a direct video ID, and tag auto-matched YouTube results as "Gợi ý tự động — cần kiểm tra" (or require explicit operator selection) rather than immediately marking them `VALID`.

#### F-14 — Operator UX & Destructive-Action Guard Gaps
- **Severity:** `MEDIUM`
- **Blocks Phase 1:** **No (Operator safety)**
- **Affected Module:** UI & Operator Usability
- **File & Symbol:** `src/components/TvControlWorkspace.tsx` (L641, L749, L1237–1245, L1274); `src/components/HistoryModal.tsx` (L110–118); `src/App.tsx` (L1748); `src/views/KaraokeRegistrationView.tsx` (L1075)
- **Evidence:**
  - **"Xoá tất cả" in `Hàng chờ`** (`TvControlWorkspace.tsx:1237`) and **"Xoá lịch sử" in `HistoryModal`** (`HistoryModal.tsx:110`) execute immediately with **no confirmation dialog**.
  - **Sidebar `Lời chúc` badge** (`App.tsx:1748`) shows total `wishes.length` (including approved and hidden) instead of pending count, inconsistent with `Đăng Ký Karaoke` which shows `pendingRequestsCount`.
  - **Full `Hàng chờ` panel** (`TvControlWorkspace.tsx:1274`) renders generic `<SongArtwork>` instead of `entry.song.thumbnailUrl` (unlike the mini queue and catalog).
  - **`Chế độ toàn màn hình`** (`TvControlWorkspace.tsx:749`) fullscreens the operator console rather than the TV, which is ambiguous in a dual-screen setup.
  - **`Đăng Ký Karaoke`** exposes raw internal ID `queue-req-...` (`KaraokeRegistrationView.tsx:1075`).
- **Business Impact:** One misclick during a busy reception can wipe the entire queue or the night's keepsake song history.
- **Recommended Resolution:** Add inline confirmation steps for "Xoá tất cả" (Queue) and "Xoá lịch sử" (History), show pending count on the `Lời chúc` badge, render YouTube thumbnails in the full queue list, clarify the fullscreen button label, and hide raw internal IDs from operator UI.

#### F-15 — Monolithic `src/App.tsx` (1,926 lines) & Dual `localStorage` + SQLite State Drift
- **Severity:** `MEDIUM`
- **Blocks Phase 1:** **No (Maintainability)**
- **Affected Module:** Application Architecture
- **File & Symbol:** `src/App.tsx` (lines 1–1926)
- **Evidence:**
  - `App.tsx` mixes 9 distinct domains in one component and writes every state change to both `localStorage` (`usePersistentState`) and SQLite (`saveSnapshot`), creating two competing persistence layers in Tauri mode.
- **Business Impact:** High regression risk during Phase 2 feature work; subtle state divergence between `localStorage` and SQLite.
- **Recommended Resolution:** Extract cohesive hooks (`useExternalTvSync`, `useKaraokeRegistrations`, `useYouTubeSearch`) and make SQLite the single persistence backend in Tauri mode (keeping `localStorage` strictly for browser-preview fallback).

---

### LOW Findings

#### F-16 — Severe Documentation Drift Across `README.md`, `ROADMAP.md`, `MISSING_FUNCTIONS_SPEC.md` & Previous Audit
- **Severity:** `LOW`
- **Blocks Phase 1:** **No**
- **Affected Module:** Documentation
- **Files:** `README.md`, `ROADMAP.md`, `docs/MISSING_FUNCTIONS_SPEC.md`, `docs/PROJECT_AUDIT_AND_IMPROVEMENTS.md`, `src/styles/layout.css:2`
- **Evidence:**
  - `README.md` still describes removed 4-view navigation (`ActionBar`, `KaraokePlayer`, `StageDock`, `CeremonyView`, `GuestsView`).
  - `ROADMAP.md` still lists Karaoke as a 1s simulated timer, Guest QR as unreachable, and SQLite bugs as open, while falsely checking off `autoApproveRequests` as `[x]` Done (not implemented).
  - `docs/MISSING_FUNCTIONS_SPEC.md` still references removed `CeremonyView`, `StageDock`, `KaraokePlayer`, `guest_server.rs`, `GuestPortal.tsx`, and `002_complete_schema.sql`.
  - `docs/PROJECT_AUDIT_AND_IMPROVEMENTS.md` marks External TV, Guest Portal, Registration Management, and Wish Moderation as `Done` despite F-01 through F-09.
  - `src/styles/layout.css:2` still contains an obsolete header comment mentioning `Bottom ActionBar`.
- **Business Impact:** Misleads developers and operators on actual architecture, setup, and recovery procedures.
- **Recommended Resolution:** Rewrite `README.md` to match the 5-page architecture and add wedding-day setup/recovery runbooks; archive or synchronize `ROADMAP.md`, `MISSING_FUNCTIONS_SPEC.md`, and `PROJECT_AUDIT_AND_IMPROVEMENTS.md`.

#### F-17 — Confirmed Dead Code, Unused Dependencies & Unused Tauri Command/Event Wiring
- **Severity:** `LOW`
- **Blocks Phase 1:** **No**
- **Affected Module:** Codebase Hygiene (see Section D for full inventory)
- **Evidence:** Unused `@tauri-apps/plugin-opener` dependency, uninvoked `get_guest_portal_status` Rust command, dead `TV_ACTION_EVENT` / `TvOverlayProps.onTogglePlay` / `onNext` wiring, unused `YouTubeStagePlayer` props (`syncTime`, `onStateChange`), unused `MusicRequestsModerator.isProcessing()`, unused `SUPPORTED_VIDEO_EXTENSIONS`, and unused `SettingsViewProps.initialTab`.
- **Recommended Resolution:** Remove confirmed dead code and dependencies in a dedicated cleanup commit after critical fixes land.

---

## C. Requirements Matrix

| Requirement | Expected Behavior | Actual Implementation | Evidence | Status |
|---|---|---|---|---|
| **Sidebar: Exact 5 Destinations** | `Kho bài hát`, `Hàng chờ`, `Lời chúc`, `Đăng Ký Karaoke`, `Cài đặt` | Implemented in `Sidebar.tsx`; no legacy `CeremonyView`, `GuestsView`, `ActionBar`, `StageDock`, or `Song Box` routes/components in `src/` | `src/components/Sidebar.tsx:165–225`, `src/types.ts:1`, `src/App.tsx:1764–1880` | **VERIFIED** |
| **Kho bài hát** | Search/browse songs, metadata, direct play/queue, handle unavailable YouTube results | YouTube search + 24h cache + direct URL/ID fallback work; oEmbed failures silently return fake playable song (`F-13`) | `src/components/TvControlWorkspace.tsx:772–1067`, `src/youtube.ts:163–420` | **PARTIALLY VERIFIED** |
| **Hàng chờ** | Real queue, order, permitted ops, playback state, no duplicates | Duplicate check & reorder work; `playSongNow` orphans linked registration (`F-09`); full queue lacks thumbnail & clear confirmation (`F-14`) | `src/App.tsx:1120–1202, 1423–1446`, `src/components/TvControlWorkspace.tsx:1221–1335` | **PARTIALLY VERIFIED** |
| **Lời chúc** | Guest QR wishes only, pending/processed, explicit approve/hide, Guest QR-only TV presentation, no active Karaoke interruption | Moderation UI exists, but `origin` check is bypassed for `undefined` and DB coerces all rows to `"guest-qr"` (`F-03`); presenting wish kills active Karaoke (`F-01`); `/api/wish` has no rate limit/sanitization (`F-04`) | `src/App.tsx:346–353, 1606–1662`, `src/db.ts:406, 567`, `src/components/TvOverlay.tsx:454–571`, `src-tauri/src/guest_portal.rs:454–519` | **FAILED** |
| **Đăng Ký Karaoke** | Table/guest/song/status, Guest QR + `Đăng ký hộ khách`, approve/reject/cancel, exactly 1 queue entry, never auto-plays, tracks lifecycle | Approval never auto-plays and uses `BEGIN IMMEDIATE` + in-flight lock; however, source (`guest-qr` vs `operator`) is not tracked (`F-06`), `saveSnapshot` can overwrite approved queue rows (`F-02`), and `playSongNow` orphans `APPROVED` state (`F-09`) | `src/views/KaraokeRegistrationView.tsx`, `src/services/musicRequestsService.ts:557–713`, `src/db.ts:902–1017` | **PARTIALLY VERIFIED** |
| **Cài đặt** | Persist real settings, clearly distinguish future/unsupported controls | Core settings persist (`inputDevice` included), but 7+ audio/lyric/pitch controls have no engine effect (`F-12`) and `resetWeddingEventData` leaves `room_identity` intact (`F-02`) | `src/views/SettingsView.tsx`, `src/db.ts:358–378, 644–699` | **PARTIALLY VERIFIED** |
| **Workflow 1: Direct Operator Song Selection** | Direct queue/playback; no registration, fabricated guest, wish, or Guest QR TV permission | Direct play/queue creates no registration or wish and defaults singer to `"Sân khấu chính"`; side-effect bug only when song already exists from an approved registration (`F-09`) | `src/App.tsx:1120–1164, 1423–1446` | **PARTIALLY VERIFIED** |
| **Workflow 2: Guest Karaoke Registration** | Guest QR → Room Code validation → `PENDING` → operator approve/reject → 1 queue entry → no auto-play → consistent state | Room Code & forbidden-field checks exist in Rust; however, HTTP returns `200 OK` before DB persistence (`F-04`), single-`read()` TCP bug (`F-08`), and snapshot/queue overwrite race (`F-02`) | `src-tauri/src/guest_portal.rs:618–878`, `src/App.tsx:484–545, 1238–1270`, `src/db.ts:902–1017` | **FAILED** |
| **Workflow 3: Operator "Đăng ký hộ khách"** | Explicit form in `Đăng Ký Karaoke`, persisted as operator-originated, separate from direct selection, follows approval workflow | Explicit form exists and creates `PENDING` registration; fails to persist/display operator source and stamps `"Khách gửi qua QR"` on queue note (`F-06`) | `src/views/KaraokeRegistrationView.tsx:481–595`, `src/App.tsx:1333–1365`, `src/services/musicRequestsService.ts:651` | **PARTIALLY VERIFIED** |
| **Workflow 4: Guest Wishes** | Guest QR → validate → `origin: "guest-qr"` + `PENDING` → approve/hide → only approved Guest QR on TV → never replaces active Karaoke | Fails on wish `origin` enforcement (`F-03`), active Karaoke replacement (`F-01`), and `/api/wish` validation/rate-limiting (`F-04`) | `src/components/TvOverlay.tsx:454–571`, `src/App.tsx:350, 1641`, `src/db.ts:406`, `src-tauri/src/guest_portal.rs:454–519` | **FAILED** |
| **Workflow 5: Karaoke Playback & External TV** | Single authoritative state, synced Desktop/TV, no duplicate transitions, reconnect restores state, TV presentation doesn't alter audio | HDMI hot-plug (`display_events.rs` + `externalDisplay.ts`) is well-designed; fails on mid-song reconnect restarting at `00:00`, 500ms full-state IPC loop, missing `TV_ENDED_EVENT` idempotency (`F-07`), and wish presentation killing audio (`F-01`) | `src/TvDisplayWindow.tsx`, `src/externalDisplay.ts`, `src/components/YouTubeStagePlayer.tsx`, `src/App.tsx:857–1088` | **FAILED** |
| **SQLite Persistence & Transactions** | Persist `Wish.table/status/origin`, `QueueEntry.note`, `AppSettings.inputDevice`, history, welcome media, Room Code; atomic, rollback-safe, FK enforced | All listed columns exist in `001_init.sql` and are read/written in `db.ts`; fails on unserialized transactions, silent `saveSnapshot` errors, `origin` coercion, missing `PRAGMA foreign_keys = ON`, non-transactional reset, and startup error wipe (`F-02`, `F-03`, `F-05`, `F-10`) | `src-tauri/migrations/001_init.sql`, `src/db.ts` | **FAILED** |
| **Automated Verification (`tsc`, `build`, `cargo test`)** | Typecheck, production build, and Rust tests pass cleanly | Execution denied by tool permission checks during audit; no frontend test runner or linter configured in `package.json` | `package.json`, `src-tauri/src/guest_portal.rs:1109–1353`, `src-tauri/src/welcome_media.rs:241–322` | **NOT TESTABLE** |
| **Documentation Consistency** | Docs match actual 5-page architecture and implementation | `README.md`, `ROADMAP.md`, `MISSING_FUNCTIONS_SPEC.md`, and `PROJECT_AUDIT_AND_IMPROVEMENTS.md` are out of sync (`F-16`) | `README.md`, `ROADMAP.md`, `docs/*.md` | **FAILED** |

---

## D. Dead Code Inventory

> No files or symbols were deleted during this audit. Dynamic Tauri commands, event listeners, and cross-window messages were verified before classification.

| Item | Location | Classification | Rationale / Safe Deletion Note |
|---|---|---|---|
| `@tauri-apps/plugin-opener` & `tauri-plugin-opener` | `package.json:14`, `src-tauri/Cargo.toml:22`, `src-tauri/src/lib.rs:147`, `src-tauri/capabilities/default.json:18` | `CONFIRMED_DEAD` | Registered as plugin/dependency but never imported or called in `src/` or `src-tauri/src/`. Safe to remove if no external link opening is planned. |
| `get_guest_portal_status` Tauri command | `src-tauri/src/guest_portal.rs:1092`, `src-tauri/src/lib.rs:157` | `CONFIRMED_DEAD` | Registered in `invoke_handler` but never invoked anywhere in `src/` (frontend uses `sync_guest_portal_identity` and `check_guest_portal_health`). |
| `TV_ACTION_EVENT` + `TvOverlayProps.onTogglePlay` / `onNext` | `src/tvDisplay.ts:14,66`, `src/TvDisplayWindow.tsx:7,101–110`, `src/App.tsx:51,864–867`, `src/components/TvOverlay.tsx:58–59` | `CONFIRMED_DEAD` | `TvOverlay` never destructures or calls `onTogglePlay` or `onNext`; `TV_ACTION_EVENT` can never be emitted. |
| `YouTubeStagePlayerProps.syncTime` & `onStateChange` | `src/components/YouTubeStagePlayer.tsx:118,123,232–238,381–394` | `CONFIRMED_DEAD` | No caller passes `syncTime`, `onStateChange`, or `isMaster={false}` (both callers pass `isMaster`). |
| `MusicRequestsModerator.isProcessing()` | `src/services/musicRequestsService.ts:283–285` | `CONFIRMED_DEAD` | Never called; `App.tsx` manages `processingRequestIds` separately. |
| `SUPPORTED_VIDEO_EXTENSIONS` | `src/welcomeMedia.ts:8–14` | `CONFIRMED_DEAD` | Exported constant with zero imports. |
| `EMPTY_COUPLE` | `src/data.ts:14–22` | `CONFIRMED_DEAD` | Exported only to spread into `DEFAULT_COUPLE` inside the same file. |
| `SettingsViewProps.initialTab` | `src/views/SettingsView.tsx:75,156,203–205` | `CONFIRMED_DEAD` | Never passed by `App.tsx` (always defaults to `"wedding"`). |
| `SONGS`, `getSong`, `getLyricState`, local 1s timer, non-YouTube `TvOverlay` lyric canvas | `src/data.ts:4–12`, `src/utils.ts:76–103`, `src/App.tsx:1090–1108`, `src/components/TvOverlay.tsx:752–813` | `POTENTIALLY_UNUSED` | Unreachable today (`SONGS` is `[]` and all search results have `youtubeVideoId`), but intentionally staged for Phase 2 local offline karaoke playback. Retain if Phase 2 adds local files; otherwise remove. |
| `AppSettings` local-audio fields (`inputDevice`, `micVolume`, `vocalOffByDefault`, `crossfade`, `keepPitch`) | `src/types.ts:166–180`, `src/views/SettingsView.tsx`, `src/db.ts` | `POTENTIALLY_UNUSED` | Persisted and rendered in Settings UI, but have no runtime playback consumer yet. |
| `Bottom ActionBar` CSS comment | `src/styles/layout.css:2` | `OBSOLETE_REFERENCE` | Stale comment from removed `ActionBar` component. |
| `CeremonyView`, `GuestsView`, `ActionBar`, `StageDock`, `KaraokePlayer` doc references | `README.md`, `ROADMAP.md`, `docs/MISSING_FUNCTIONS_SPEC.md` | `OBSOLETE_REFERENCE` | Removed pages/components still documented as active or planned. |
| `display_events.rs`, `welcome_media.rs`, `externalDisplay.ts`, `WelcomeVideoLayer.tsx`, `WelcomeMediaSettingsCard.tsx`, `HistoryModal.tsx`, `keepsakeExport.ts`, `useOperatorHotkeys.ts` | `src-tauri/src/`, `src/` | `SHARED` / `ACTIVE` | Actively used across Desktop Console and External TV Display; must be preserved. |

---

## E. Missing Functionality

### Required Before Phase 1 Can Pass
1. **Non-destructive Guest Wish TV presentation** (must not unmount or interrupt active YouTube Karaoke playback).
2. **Serialized, error-propagating SQLite persistence** with `PRAGMA foreign_keys = ON`, transactional `resetWeddingEventData()` clearing `room_identity`, and safe startup error handling (no silent DB wipe).
3. **Strict `origin === "guest-qr"` enforcement** across `App.tsx`, `db.ts`, and backup import.
4. **Reliable Guest QR HTTP server** with proper `Content-Length` body reading, `Origin`/`Host` validation, `/api/wish` rate limiting + sanitization + dedup, per-IP rate-limit ceiling, and confirmed persistence before returning `200 OK`.
5. **Distinct registration source tracking** (`"guest-qr"` vs `"operator"`) in `MusicRequest`, SQLite, queue notes, and `Đăng Ký Karaoke` UI.
6. **TV reconnect playback-position restoration** + removal of 500ms full-state IPC loop + `TV_ENDED_EVENT` idempotency guard.
7. **`playSongNow` registration lifecycle reconciliation** so direct playback never strands `APPROVED` registrations.
8. **Backup/restore inclusion of `musicRequests`** with schema validation.
9. **Passing verification run** of `npx tsc --noEmit`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml`.

### Recommended Before Phase 2
1. Confirmation dialogs for destructive actions (`Hàng chờ → Xoá tất cả`, `Lịch sử → Xoá lịch sử`).
2. Honest disabled/future-labeled state for unimplemented local-only audio/pitch/lyric settings.
3. Frontend unit tests (`vitest`) covering `musicRequestsService.ts`, `db.ts`, `utils.ts`, `welcomeMedia.ts`, `keepsakeExport.ts`, plus `eslint`.
4. Synchronized `README.md`, `ROADMAP.md`, and operator wedding-day troubleshooting/recovery guide.
5. Explicit operator verification before marking auto-searched YouTube tracks `VALID` on Guest QR registrations.

### Optional Future Improvements (Phase 2+)
1. Offline local `.mp4`/`.webm`/`.lrc` karaoke library & dual-track audio engine (vocal/beat toggle, pitch shifting, hardware output routing, crossfade).
2. Public tunnel / 4G-5G Guest QR access option.
3. Refactoring `src/App.tsx` into modular hooks.

---

## F. Wedding-Day Operational Risk Register

| Rank | Risk | Likelihood | Impact | Detection Method | Mitigation |
|---|---|---|---|---|---|
| **1** | **Operator presents a guest wish while someone is singing → kills active Karaoke audio/video (`F-01`)** | High | Critical | Test presenting a wish during active YouTube playback on External TV | Render wishes as non-destructive overlay or block fullscreen wish while `song && isPlaying` |
| **2** | **HDMI cable bumped / reconnected mid-song → song restarts from `00:00` (`F-07`)** | High | High | Unplug/replug HDMI at 01:30 of a song | Pass current `time` as initial seek to `YouTubeStagePlayer` on TV mount |
| **3** | **Guests on iOS/Android get intermittent `400 Bad Request` on venue Wi-Fi due to single `TcpStream::read()` (`F-08`)** | High | High | Submit POST requests with split TCP packets from real iOS/Android phones | Loop reads until `Content-Length` bytes are received |
| **4** | **SQLite lock/error on startup wipes saved wedding wishes & queue (`F-05`), or concurrent `saveSnapshot` drops approved queue entries (`F-02`)** | Medium | Critical | Simulate DB read error on startup & concurrent approval + snapshot save | Serialize DB writes via async mutex, separate `empty` vs `error` on init, stop destructive full-table rewrites |
| **5** | **Guest submits wish/registration during app restart → sees `200 OK` but submission is lost (`F-04`)** | Medium | High | POST `/api/request` while main webview is reloading | Persist in Rust or await confirmed persistence before returning `200 OK` |
| **6** | **YouTube API quota exhausted or venue internet drops during reception (`F-13`)** | Medium | Critical | Exhaust quota or disconnect internet | Direct URL/ID paste works at 0 quota (already present); clearly document offline limitation (no local karaoke playback in Phase 1) |
| **7** | **Accidental single click on "Xoá tất cả" (Queue) or "Xoá lịch sử" wipes event data (`F-14`)** | Medium | High | Click either button in live console | Add inline two-step confirmation matching "Tạo tiệc mới" |
| **8** | **Guest spams `/api/wish` or spoofs `sessionId` to bypass rate limits (`F-04`, `F-08`)** | Low–Medium | High | Burst-POST `/api/wish` and `/api/request` with rotating `sessionId` | Add per-IP rate limiting, sanitization, and dedup to both endpoints |
| **9** | **New wedding event reset resurrects previous wedding's Room Code on restart (`F-02`)** | High | Medium | Run "Tạo tiệc mới", restart app, inspect Room Code | Clear `room_identity` inside transactional `resetWeddingEventData()` |

---

## G. Prioritized Remediation Plan (Dependency-Aware Order)

1. **Step 1 — Persistence & Transaction Foundation (`F-02`, `F-05`, `F-03` DB layer)**
   - Add async write-serialization mutex in `src/db.ts` and execute `PRAGMA foreign_keys = ON` on DB open.
   - Distinguish `empty` vs `error` in `initializeDatabase()` so startup errors never wipe SQLite.
   - Fix `resetWeddingEventData()` to run in a single transaction and delete `room_identity`.
   - Stop `db.ts:406` from coercing `wishes.origin` to `"guest-qr"`; add error propagation from `saveSnapshot()` (or replace snapshot rewrites with targeted transactional mutations).
2. **Step 2 — Core Workflow Integrity (`F-01`, `F-03` UI layer, `F-06`, `F-09`)**
   - Fix `TvOverlay.tsx` so presenting a Guest Wish never unmounts/interrupts active `<YouTubeStagePlayer>` playback.
   - Tighten `App.tsx` wish origin checks to strict `wish.origin !== "guest-qr"`.
   - Add explicit `source` (`"guest-qr" | "operator"`) to `MusicRequest` & `music_requests`, update queue notes and `KaraokeRegistrationView`.
   - Reconcile linked registrations when `playSongNow` removes a matching queued song.
3. **Step 3 — LAN Guest Portal Hardening (`F-04`, `F-08`)**
   - Fix HTTP `Content-Length` body reading in `guest_portal.rs`.
   - Add sanitization, length limits, dedup, and rate limiting to `POST /api/wish`; enforce per-IP rate limit ceiling and `Origin`/`Host` validation on both POST endpoints; bound connection concurrency and wake listener on `stop()`.
   - Ensure Guest QR submissions are durably persisted before returning `HTTP 200 OK`.
4. **Step 4 — External TV Sync & Playback Stability (`F-07`, `F-13`)**
   - Pass current playback position to `YouTubeStagePlayer` on TV mount/reconnect.
   - Remove `time` from `TV_STATE_EVENT` broadcast dependencies to eliminate the 500ms full-state IPC loop.
   - Add idempotency guard to `handleYouTubeEnded` and align non-YouTube end handling.
   - Surface oEmbed validation failures on direct YouTube URLs and stop auto-marking unverified background search matches as `VALID`.
5. **Step 5 — Backup/Restore, Operator Safety UX & Cleanup (`F-10`, `F-12`, `F-14`, `F-16`, `F-17`)**
   - Include `musicRequests` + payload validation in `keepsakeExport.ts`.
   - Add confirmations for "Xoá tất cả" (Queue) and "Xoá lịch sử", fix `Lời chúc` badge count and full-queue thumbnails, and clearly mark/disable local-only settings.
   - Remove confirmed dead code/dependencies (`plugin-opener`, `get_guest_portal_status`, dead `TV_ACTION_EVENT` wiring, unused props/exports).
   - Update `README.md`, `ROADMAP.md`, and `docs/` to match reality.
6. **Step 6 — Verification & Automated Tests (`F-11`)**
   - Run and verify `npx tsc --noEmit`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`.
   - Add frontend unit tests (`vitest`) for moderation, persistence helpers, backup/restore, and room-code utilities.

---

## H. Final Phase 1 Acceptance Decision

**Decision: `INCOMPLETE` — Hold Phase 2.**

Phase 1 may be marked **COMPLETE** only when **every** item below is verified with passing runtime and automated evidence:

- [ ] Presenting and dismissing a Guest Wish while YouTube Karaoke is playing on External TV does **not** stop, mute, or restart the active song (`F-01`).
- [ ] All SQLite writes are serialized, `PRAGMA foreign_keys = ON` is active, `saveSnapshot` cannot silently drop errors or overwrite atomic registration approvals, `resetWeddingEventData` is transactional and clears `room_identity`, and a startup DB read error never wipes existing data (`F-02`, `F-05`).
- [ ] Only wishes with `status === "APPROVED"` **and** `origin === "guest-qr"` (strict equality, preserved faithfully through SQLite and backup import) can be presented on TV (`F-03`).
- [ ] `POST /api/wish` and `POST /api/request` properly read full `Content-Length` bodies, enforce `Origin`/`Host`, per-IP rate limiting, sanitization, and duplicate prevention, and confirm durable persistence before returning `200 OK` (`F-04`, `F-08`).
- [ ] Operator-originated `"Đăng ký hộ khách"` registrations persist and display their operator source distinctly from Guest QR registrations (`F-06`).
- [ ] Unplugging and reconnecting External TV mid-song restores playback near the current timestamp without restarting from `00:00`, without 500ms full-state IPC floods, and without duplicate end transitions (`F-07`).
- [ ] Direct `playSongNow` never leaves an orphaned `APPROVED` registration in `Đăng Ký Karaoke` (`F-09`).
- [ ] Event backup export/import preserves `musicRequests` and validates imported records (`F-10`).
- [ ] `npx tsc --noEmit`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml` all execute and pass with zero errors, and core moderation/persistence unit tests are in place (`F-11`).
