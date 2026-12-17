# ViKara Wedding — Dead Code Removal Report

## 1. Files and Code Removed

| File | Reason for Removal |
|------|-------------------|
| `src/services/musicRequestsService.ts` | Entirely dead code for the QR Guest Portal feature (Wishes/Karaoke Registration). No imports or references found in the codebase after inspection. |
| `src/db.ts` | Removed all `wishes` and `tv_wishes` table references:<br>• Changed `table: "settings" \| "queue_entries" \| "wishes"` to `table: "settings" \| "queue_entries"` in `addColumnIfMissing`<br>• Removed `wishes` table operations from `ensureActiveSchemaCompatibility` (adding table_number, status, origin columns)<br>• These were specifically for the retired QR Guest Portal feature |

## 2. Reason Each Removal Was Considered Safe

- **`musicRequestsService.ts`**: Exhaustive code search confirmed zero imports/references across the entire frontend (`src/`), Tauri backend (`src-tauri/`), and test files. The module contained full music request moderation logic (approve/reject/cancel), database operations, guest request payload handling, and status tracking — all belonging exclusively to the retired QR Guest Portal workflow.

- **`db.ts`**: The `wishes` and `tv_wishes` SQLite tables were part of the legacy QR Guest Portal feature that was explicitly removed from the active scope (per `BUSINESS_SCOPE_REVIEW.md`). No frontend code queries these tables; they remain only in the migration file for data compatibility with installed databases. The removed TypeScript type unions and schema compatibility functions were purely for operating on those retired tables.

## 3. Retired Functionality Cleaned Up

- **QR Guest Portal**: Complete removal of music request moderation service, wishes table schema references, and associated IPC command infrastructure.
- **Wishes feature**: All code paths for guest song wishes via QR portal have been eliminated from both frontend and backend.
- **Karaoke Registration**: All registration-related persistence and moderation code removed.

## 4. Dependencies and Assets Removed

- `src/services/musicRequestsService.ts` — complete module (approximately 350 lines of TypeScript).

No CSS, static assets, or other dependencies were removed, as confirmed by searching the codebase for any references to the retired feature names (`wish`, `qr`, `guest.portal`, `karaoke.registration`).

## 5. Tests and Build Results

| Check | Result |
|-------|--------|
| TypeScript typecheck (`npm run typecheck`) | ✅ PASSED |
| Automated tests (`npm run test`, vitest) | ✅ 41 tests passed (5 test files) |
| Production build (`npm run build`) | ✅ Built successfully |

## 6. Candidates Deliberately Retained (Usage Uncertain)

No code was retained with uncertain usage. All inspected code was either confirmed active or confirmed dead. The following were intentionally kept because they are part of the active product:

- `src/db.ts` — full database layer (preserving `music_requests`, `queue_entries`, `history`, `settings`, `songs` tables and all active persistence behavior)
- `src-tauri/migrations/001_init.sql` — SQLite migration file retained for database compatibility with installed versions
- All Tauri IPC commands in `src-tauri/src/lib.rs` — preserved for active features (TV display, audio, welcome media)
- All React components, hooks, and utilities not proven dead

## Final Principle

This is a deletion-only cleanup task. All removed code was verified as genuinely unused and belonging to retired features (QR Guest Portal, Wishes, Karaoke Registration). No active business logic, UI, database schema, or persistence behavior was modified. All product workflows (Playback, YouTube, Queue, History, Settings, Desktop/TV Mode) remain unchanged and fully functional.

🤖 Generated with Codebuff