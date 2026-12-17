# ViKara Wedding — Historical Project Audit & Improvement Plan

> **Historical snapshot (2026-12-14):** This audit describes an earlier product scope. Its Guest Portal/QR, Wishes, and Karaoke Registration references are not current requirements or planned work. See the root [README](../README.md) and [ROADMAP](../ROADMAP.md) for retained scope.

> **Last Audited:** 2026-12-14  
> **Scope:** Desktop Karaoke Operator Console (`Kho bài hát`, `Hàng chờ`, `Lời chúc`, `Đăng Ký Karaoke`, `Cài đặt`), External TV Display (`TvDisplayWindow`), LAN Guest QR Portal (`guest_portal.rs`), SQLite Persistence (`001_init.sql` + `db.ts`).

---

## 1. Current Project Status Summary

| Module | Status | Notes |
|---|---|---|
| **Desktop Operator Shell & Navigation** | Done | Dark/Light theme, `Kho bài hát`, `Hàng chờ`, `Lời chúc`, `Đăng Ký Karaoke`, `Cài đặt`, keyboard hotkeys, keepsake export (PDF/CSV/JSON), event reset |
| **External TV Display (HDMI)** | Done | Auto-open on external monitor, Windows `WM_DISPLAYCHANGE` hot-plug, Welcome / Welcome Video / YouTube Karaoke / Guest Wish states, clean YouTube end-screen suppression |
| **Đăng Ký Karaoke (Registration Management)** | Done | Full lifecycle (`PENDING`, `APPROVED`/Queued, `PLAYING`, `COMPLETED`, `REJECTED`, `CANCELLED`), atomic SQLite transactions, duplicate/rate-limit protection, zero `Song Box` remnants |
| **LAN Guest QR Portal (Rust)** | Done | Embedded HTTP server on LAN IP, room-code validation, forbidden-field spoofing protection, rate-limiting & dedup, unit tests in `guest_portal.rs` |
| **SQLite Schema** | Consolidated | Single schema file `src-tauri/migrations/001_init.sql` |
| **Playback Engine** | Partial (YouTube Only) | Full YouTube IFrame Karaoke works; local offline video/audio files, pitch shifting, vocal/beat toggle, and crossfade are not yet implemented |
| **Documentation & Automated Tests** | Needs Update | `README.md`, `ROADMAP.md`, and `docs/MISSING_FUNCTIONS_SPEC.md` still reference removed pages; no frontend test runner or linter configured |

---

## 2. Priority Improvements Needed

### P0 — Bugs & Data Persistence Gaps (Fix First)

- [x] **Persist Missing Fields in SQLite (`src-tauri/migrations/001_init.sql` + `src/db.ts`)**
  - `Wish.table`: Persisted in `wishes.table_number` alongside `wishes.status` and `wishes.origin`.
  - `QueueEntry.note`: Persisted in `queue_entries.note` (both `saveSnapshot` and `approveMusicRequestInDb`).
  - `AppSettings.inputDevice`: Persisted in `settings.input_device`.
- [x] **Guest Wishes Moderation (`Lời chúc` panel in `TvControlWorkspace.tsx`)**
  - Incoming Guest QR wishes arrive as `PENDING` with `origin: "guest-qr"`.
  - Operators can filter (`Tất cả`, `Chờ duyệt`, `Đã duyệt`, `Đã ẩn`), explicitly **Duyệt** or **Ẩn** wishes, and only **APPROVED** Guest QR wishes can be presented on TV.

---

### P1 — Wedding-Day Reliability & Operator UX

- [x] **YouTube API Quota Protection & Direct URL Fallback (`src/youtube.ts`)**
  - Persisted YouTube search cache in `localStorage` (`vikara.ytSearchCache.v1`, 24-hour TTL, max 60 entries) so repeated searches across restarts use 0 API quota.
  - Added `extractYouTubeVideoId()` and `resolveDirectYouTubeSong()` (via public oEmbed) so pasting any YouTube URL or 11-character video ID into `Kho bài hát`, `Đăng Ký Karaoke` track lookup, or `Đăng ký hộ khách` works with **zero API quota** (even without `VITE_YOUTUBE_API_KEY`).
- [ ] **Offline Local Karaoke Fallback (Optional / Venue Wi-Fi Safety)**
  - Add local `.mp4` / `.webm` karaoke folder import + local stage `<video>` player so the wedding stage can still run if venue Wi-Fi drops.
- [x] **Honest Audio/Karaoke Settings (`src/views/SettingsView.tsx`)**
  - Clearly labeled `Thiết bị đầu ra`, `Âm lượng Micro / Giọng mẫu`, `Chuyển bài mượt`, and `Mặc định tắt giọng ca sĩ hướng dẫn` so operators know which controls apply to Windows default output vs. future local multi-track sources.
- [x] **Explicit "Đăng ký hộ khách" (Register on Behalf of Guest) Workflow (`src/views/KaraokeRegistrationView.tsx`)**
  - Added an explicit **Đăng ký hộ khách** form inside `Đăng Ký Karaoke` requiring Table + Guest Name + Song (plus optional Artist and direct YouTube URL/ID), creating a persisted `PENDING` registration without mixing with direct `Kho bài hát` selection.

---

### P2 — Code Quality, Testing & Documentation

- [ ] **Update Outdated Documentation**
  - Update [README.md](../README.md) to reflect the actual approved screens (`Kho bài hát`, `Hàng chờ`, `Lời chúc`, `Đăng Ký Karaoke`, `Cài đặt`) instead of removed `CeremonyView`, `GuestsView`, `ActionBar`, and `StageDock`.
  - Update [ROADMAP.md](../ROADMAP.md) and [docs/MISSING_FUNCTIONS_SPEC.md](./MISSING_FUNCTIONS_SPEC.md) to remove obsolete ceremony/legacy items and mark completed features.
- [ ] **Add Frontend Linting & Unit Tests (`package.json`)**
  - Add `eslint` (`npm run lint`) and `vitest` (`npm test`) to cover:
    - `musicRequestsService.ts` (approval atomicity, duplicate prevention, cancellation, lifecycle transitions, unauthorized actor blocking)
    - `utils.ts` (room code sanitization, couple validation, time/key helpers)
    - `welcomeMedia.ts` (config validation, blob URL rejection)
    - `keepsakeExport.ts` (backup JSON parse/export, CSV escaping)
- [ ] **Refactor `src/App.tsx` (~1,800 lines)**
  - Extract cohesive custom hooks to reduce complexity and accidental regressions:
    - `useExternalTvSync` (monitor polling, window placement, TV state events)
    - `useKaraokeRegistrations` (Guest QR listener, moderation actions, lifecycle sync)
    - `useYouTubeSearch` (search, pagination, abort handling)
- [ ] **4G/5G Guest QR Access (Future Enhancement)**
  - Currently Guest QR requires phones to join the same Wi-Fi LAN as the operator laptop. Adding an optional public tunnel URL override in `Settings → Phòng & mã QR` would let guests on mobile data scan and register.

---

## 3. Local Verification Checklist

Run these commands locally after any change:

```powershell
npx tsc --noEmit
npm run build
cargo test --manifest-path src-tauri\Cargo.toml
```

> **SQLite Note:** Because migrations were consolidated into a single `001_init.sql`, delete any old local dev DB at `%APPDATA%\com.mductran.weddingkaraoke\vikara.db` once if `tauri-plugin-sql` reports a migration checksum mismatch.
