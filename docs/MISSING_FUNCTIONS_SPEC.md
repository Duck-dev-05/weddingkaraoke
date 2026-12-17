# ViKara Wedding — Historical Missing Functions & Technical Specification

> **Superseded historical proposal:** This document describes a prior product direction. Guest Portal/QR, Wishes, Karaoke Registration, and local Karaoke proposals are not current requirements. See the root [README](../README.md) and [ROADMAP](../ROADMAP.md) for retained scope.

This document details every function, hook, Tauri Rust command, and SQLite migration needed to turn the current UI/state prototype into a complete offline-capable wedding karaoke & ceremony system.

---

## 1. Media & Audio Playback Engine (`src/audio/` & `src/components/KaraokePlayer.tsx`)

Currently, playback in `src/App.tsx` (lines 451–457) is a `1000ms` `setInterval` counter and `CeremonyView` only toggles `ceremonyPlaying: boolean`.

### Functions to Create

| Module | Function / Hook | Responsibility |
|---|---|---|
| `src/audio/mediaEngine.ts` | `createKaraokeEngine()` | Manages an `HTMLVideoElement` / `HTMLAudioElement` routed through a Web Audio `AudioContext` graph (`MediaElementAudioSourceNode → PitchShiftNode → GainNode → AudioDestination`). |
| `src/audio/mediaEngine.ts` | `loadSongMedia(song: Song, vocalOn: boolean)` | Resolves local file URL via Tauri `convertFileSrc(path)`, loads video/audio stream, and selects either the guide-vocal track or instrumental beat track. |
| `src/audio/mediaEngine.ts` | `setVocalGuide(enabled: boolean)` | Switches between dual audio tracks or swaps L/R stereo channels (`ChannelSplitterNode` / `ChannelMergerNode`) for classic stereo-split karaoke files without interrupting playback. |
| `src/audio/mediaEngine.ts` | `setPitchSemitones(semitones: number)` | Applies real-time pitch shifting (`-6` to `+6` semitones) via an `AudioWorkletNode` (e.g. phase-vocoder / SoundTouch worklet) while preserving tempo (`1.0x`). |
| `src/audio/mediaEngine.ts` | `setOutputSink(deviceId: string)` | Calls `mediaElement.setSinkId(deviceId)` so operators can route audio to HDMI or an external USB mixer (`settings.outputDevice`). |
| `src/audio/ceremonyPlayer.ts` | `playCeremonyCue(item: CeremonyItem, options: { volume: number; crossfade: boolean })` | Plays the audio file bound to a ceremony moment; ramps `GainNode.gain` smoothly (`1.2s` linear/exponential fade) when `settings.crossfade` is enabled. |
| `src/audio/ceremonyPlayer.ts` | `fadeOutCeremony(durationMs?: number)` | Gracefully fades out ceremony background music when the MC transitions to live Karaoke. |
| `src/hooks/useMicMonitor.ts` | `useMicMonitor(inputDeviceId: string, micVolume: number)` | Optional low-latency mic level meter (`AnalyserNode`) for `SettingsView → Thiết bị âm thanh` so operators can verify the microphone input signal before guests sing. |

### TV Video Sync Requirement
### Dual-Screen Separation (Desktop Control Mode vs. TV Stage Mode)
- **Implemented UI Shell (`src/components/TvControlWorkspace.tsx`)**: When an external TV display is active (`externalTvOpen === true`), Desktop Mode hides the duplicate 16:9 stage frame (`KaraokePlayer`) and switches to a dedicated **Operator Control Center** (live TV deck + lyric monitor + pitch/vocal controls + 4 quick action cards + multi-column song catalog grid + side-by-side queue), while `TvDisplayWindow` renders the guest-facing Wedding Stage.
- **Media Engine Integration Rule**: When real `<video>` playback is wired up, **only** `TvDisplayWindow` needs to decode/render the fullscreen video frames when `externalTvOpen` is active (unless the operator explicitly toggles `"Hiện khung sân khấu"` on Desktop), saving GPU/CPU load on the operator's laptop while keeping audio playback centralized in Desktop Mode's Web Audio graph.
- In `TvOverlay.tsx`, render a muted `<video>` element (`muted={true}`) bound to the same `convertFileSrc(song.videoPath)` and synced to `time` / `isPlaying` (correcting drift only if `Math.abs(video.currentTime - time) > 0.35`) so audio plays **only** from Desktop Mode's selected audio output with zero double-audio echo.
- Add `hasEmbeddedLyrics?: boolean` on `Song`: if a `.mp4` already has burned-in karaoke lyrics, suppress the `.tv-lyrics` text overlay automatically so lyrics are not drawn twice.

---

## 2. LAN Guest QR Server & Mobile Guest Portal (`src-tauri/src/guest_server.rs` & `src/GuestPortal.tsx`)

Currently, `buildGuestUrl()` in `src/utils.ts` returns `${window.location.origin}/?room=...`, which resolves to `http://tauri.localhost` in production Tauri builds—unreachable from guests' phones.

### Rust Backend Functions (`src-tauri/src/guest_server.rs`)

| Function / Tauri Command | Signature | Responsibility |
|---|---|---|
| `start_guest_server` | `pub fn start(app: AppHandle, port: u16) -> Result<GuestServerHandle>` | Starts an embedded HTTP/WebSocket server (e.g. `axum`) on `0.0.0.0:<port>` serving the mobile guest SPA and REST endpoints. |
| `get_lan_guest_base_url` | `#[tauri::command] fn get_lan_guest_base_url() -> Result<String, String>` | Detects the primary active LAN IPv4 address (e.g. `http://192.168.1.42:1425`) so `buildGuestUrl()` generates a QR code guests on venue Wi-Fi can immediately open. |
| `GET /api/room/:code` | HTTP handler | Validates the room code (`couple.room`), returns couple names, safe public song catalog, and current queue preview. |
| `POST /api/room/:code/requests` | HTTP handler | Validates guest name + `songId`, enforces per-IP rate limiting, emits `vikara-guest-request` to Desktop Mode, and returns queue status. |
| `POST /api/room/:code/wishes` | HTTP handler | Validates guest name, optional table, and wish message (`<= 220` chars), emits `vikara-guest-wish` to Desktop Mode, and persists to SQLite. |

### Frontend Guest Portal Functions (`src/GuestPortal.tsx` & `src/main.tsx`)

| Function / Component | Responsibility |
|---|---|
| `src/main.tsx` route check | Check `new URLSearchParams(location.search).has("room")` alongside `?display=tv` to mount `<GuestPortal />` for mobile browsers. |
| `GuestPortal` component | Mobile-first Vietnamese guest page with two tabs: **Chọn bài Karaoke** (search catalog + enter singer name/table) and **Gửi lời chúc** (send wedding wish to the couple). |
| `buildGuestUrl(couple, lanBaseUrl?, publicOverrideUrl?)` | Uses `settings.publicGuestUrl` (if operator configured a Cloudflare/ngrok tunnel for 4G/5G guests), falling back to `lanBaseUrl` from Tauri, then `window.location.origin`. |

---

## 3. Database Migration & Persistence Fixes (`src/db.ts` & `src-tauri/migrations/002_complete_schema.sql`)

An audit of `001_init.sql` vs. `src/db.ts` revealed lost fields, non-transactional writes, and an unused `history` table.

### SQLite Migration `002_complete_schema.sql`

```sql
ALTER TABLE settings ADD COLUMN input_device TEXT NOT NULL DEFAULT 'default';
ALTER TABLE settings ADD COLUMN auto_approve_requests INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN public_guest_url TEXT NOT NULL DEFAULT '';

ALTER TABLE queue_entries ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE queue_entries ADD COLUMN pitch_offset INTEGER NOT NULL DEFAULT 0;

ALTER TABLE wishes ADD COLUMN guest_table TEXT NOT NULL DEFAULT '';

ALTER TABLE songs ADD COLUMN top_hit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN video_path TEXT NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN instrumental_path TEXT NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN vocal_path TEXT NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN lyrics_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE songs ADD COLUMN has_embedded_lyrics INTEGER NOT NULL DEFAULT 0;

ALTER TABLE ceremony_moments ADD COLUMN audio_path TEXT NOT NULL DEFAULT '';
```

### Functions to Update / Create in `src/db.ts`

| Function | Responsibility |
|---|---|
| `saveSnapshot(snapshot)` (fix) | Wrap the multi-table `DELETE` + `INSERT` batch inside `BEGIN IMMEDIATE TRANSACTION` … `COMMIT` (with `ROLLBACK` on error) so an unexpected shutdown never wipes saved wishes or ceremony items. |
| `readSnapshot(db)` (fix) | Restore `settings.inputDevice`, `QueueEntry.note`, `Wish.table`, and custom imported songs from `songs` instead of ignoring them. |
| `appendSongHistory(entry: HistoryEntry)` | Inserts a row into the existing `history` table (`001_init.sql` line 51) whenever a song finishes or is manually advanced after `>= 30s` of singing. |
| `listSongHistory(limit?: number)` | Reads `SELECT * FROM history ORDER BY position DESC` to power a "Lịch sử đã hát" drawer and post-wedding keepsake export. |
| `resetWeddingEventData(options: { keepSongs: boolean; keepCeremony: boolean })` | Clears `couple`, `queue_entries`, `wishes`, `requests`, `tv_wishes`, and `history` in one transaction when preparing for a new wedding client. |

---

## 4. Local Song Library & Lyric Importer (`src/library/`)

The initial `SONGS` catalog is empty; real song-library import and management are not implemented yet. Do not seed demo song metadata.

### Functions to Create

| Module | Function | Responsibility |
|---|---|---|
| `src/library/lrcParser.ts` | `parseLrc(raw: string): LyricLine[]` | Parses standard `[mm:ss.xx]` LRC files into sorted `LyricLine[]` (`{ t, text }`) compatible with `getLyricState()`. |
| `src/library/folderScanner.ts` | `importKaraokeFolder(dirPath: string)` | Scans a local folder for `.mp4` / `.mkv` / `.webm` / `.mp3`, pairs matching `.lrc` sidecar files, parses filename conventions (e.g. `Artist - Title [Key].mp4`), probes media duration, and inserts rows into SQLite `songs`. |
| `src/library/songCrud.ts` | `upsertCustomSong(song: Song)` / `deleteCustomSong(songId: string)` | Allows operators to add, edit, tag `topHit`, or remove songs in the catalog without editing TypeScript source files. |

---

## 5. Operator Workflow, Queue Enhancements & Exports (`src/utils/export.ts` & `src/hooks/useHotkeys.ts`)

| Module | Function / Component | Responsibility |
|---|---|---|
| `src/components/StageDock.tsx` | `enqueueWithSingerModal(song)` or quick inline input | Lets the operator optionally tag `requestedBy` (e.g. `"Chú Hùng · Bàn 8"`), `note`, and starting `pitch` when queuing a song from Desktop Mode, plus drag-and-drop queue reordering (`reorderQueue(fromIndex, toIndex)`). |
| `src/App.tsx` | `restartCurrentSong()` | Resets `time` to `0` and restarts media playback from the beginning when a guest asks to start over. |
| `src/hooks/useOperatorHotkeys.ts` | `useOperatorHotkeys(handlers)` | Global Desktop Mode keyboard shortcuts (ignored when typing inside `<input>` / `<textarea>` / `<select>`): `Space` play/pause, `Ctrl+ArrowRight` next song, `Ctrl+R` restart, `M` mute, `ArrowUp`/`ArrowDown` pitch or volume, `Esc` stop wish presentation. |
| `src/utils/keepsakeExport.ts` | `exportWeddingKeepsakeJson()` / `exportWishesCsv()` / `printWeddingGuestbook()` | Exports all guest wishes (`wishes`) and performed songs (`history`) as a keepsake guestbook for the couple, and supports full JSON event backup/import. |
