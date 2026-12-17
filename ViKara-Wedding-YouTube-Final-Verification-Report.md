# ViKara Wedding — YouTube Karaoke Final Verification Report

Date: 2026-12-16
Scope: YouTube search, playback, queue, QR guest song request, and YouTube API quota/key rotation.
Method: Source-code inspection plus automated typecheck, existing test suite, new regression tests, and production build.
No real Tauri window and no real YouTube video playback were run in this session.

## 1. Search Verification (source level)

| Requirement | Finding | Status |
|---|---|---|
| Search returns valid results | `searchYouTubeSongs` calls `search.list`, then `videos.list`, then content classification, relevance ranking and the official IFrame probe. Only `VALID_KARAOKE` + `iframeVerified` songs are returned. | Verified in source and tests |
| Titles, thumbnails, video info | `toYouTubeSong` maps decoded title, channel, duration, thumbnail (fallback `i.ytimg.com`), voice, key and genre. | Verified in source |
| Empty query | `searchYouTubeSongs` returns `{ songs: [] }`; `handleSearchYouTube` cancels the controller and clears results/error/loading. | Verified in source |
| Loading / empty / timeout / API error states | Loading, empty state (`EMPTY_KARAOKE_SEARCH_MESSAGE`), error banner and retry-hint states exist in `DesktopKaraokePage` and `TvControlWorkspace`. Timeout and network errors throw `YouTubeServiceError` with clear messages. | Verified in source and tests |
| Unavailable / unsuitable videos | Rejected by `evaluateYouTubeVideoResource` (deleted, private, age-restricted, region-blocked, not embeddable, not karaoke) and by IFrame probe (codes 100/101/150/2/5). | Verified in source and tests |
| Repeated searches / stale results | `createBackgroundKaraokeSearchController` aborts the previous job and ignores superseded results and partial results. Load-more is guarded by a job snapshot and de-duplicates by song id. | Verified in source and tests |
| Search failure does not interrupt playback | Search handlers only change `youtube*` state. They never change `currentSong`, `isPlaying` or the YouTube player. | Verified in source |
| Load-more state after a new search | **Defect:** if a new search started while "load more" was still running, `youtubeLoadingMore` stayed `true` and blocked later load-more clicks. | Fixed |

## 2. Playback Verification (source level)

| Requirement | Finding | Status |
|---|---|---|
| Select song and play | `playSongNow`, `playFromQueue`, `advanceSong` set `currentSong`, start a new playback session and mount `YouTubeStagePlayer`. | Verified in source |
| Pause / Resume | Operator controls toggle `isPlaying`; `YouTubeStagePlayer` syncs `playVideo`/`pauseVideo` on `isPlaying` changes. | Verified in source |
| Manual Next | `advanceSong(true)` keeps the current song when the queue is empty and advances to the first eligible entry otherwise. | Verified in source and tests |
| Auto Next after completion | `handleYouTubeEnded` uses `shouldHandlePlaybackEnded` (session guard, ignores duplicates/stale events) and advances only when `autoNext` is on. | Verified in source and tests |
| Playback errors / restricted videos | `handleYouTubeError` invalidates the video, removes it from results, marks the current song as failed, keeps the queue, pauses playback and shows an operator toast. No silent auto-substitution. | Verified in source and tests |
| Operator vs player state | Player remount key is `videoId:playbackSessionId`; session ids guard end/error events. | Verified in source |
| Settings / page changes | Desktop shell keeps `DesktopKaraokePage` mounted (`visibility: hidden`, not `display: none`). External mode keeps `TvControlWorkspace` mounted while hidden. Playback is not interrupted. | Verified in source |

## 3. Queue Verification

| Requirement | Finding | Status |
|---|---|---|
| YouTube songs enter existing queue | `addToQueue` validates eligibility, blocks duplicates and the currently playing song, appends to the single `queue` state. | Verified in source |
| QR guest requests enter same queue | **Defect:** the `vikara-guest-request` listener read `request.songTitle`, but the Rust server emits snake_case `song_title`. Every QR request was dropped before it reached the queue. | Fixed |
| QR queue ordering | **Defect:** QR requests were prepended (`[newEntry, ...current]`), which contradicted the documented behaviour ("added to the end of the queue") and put guest requests ahead of already queued songs. | Fixed |
| QR song identity / eligibility | **Defect (part of the same fix):** QR entries used the raw video ID as song id and an invalid genre value ("Nhac cuoi"), so duplicate and eligibility checks could differ from YouTube search entries. The new entry now uses the same `yt-<videoId>` identity, valid genre and eligibility check as search results. | Fixed |
| Incoming QR requests do not interrupt current song | The listener only appends to the queue and never changes `currentSong` or `isPlaying`. | Verified in source and new tests |
| Ordering, remove, reorder | Remove, drag-and-drop reorder, move-to-top/cycle order exist in both operator layouts and use the same queue state. | Verified in source |
| Manual / Auto Next, empty queue | Covered above; empty queue is safe and shows an info toast on manual Next. | Verified in source and tests |
| Queue persistence | Queue is stored in localStorage and SQLite snapshots; persisted entries are filtered through `isSongEligibleForKaraoke` on load. | Verified in source |

## 4. API Quota & Key Rotation Findings

No change was made to the key rotation strategy. The existing implementation was inspected and is covered by `youtubeFailover.test.ts`.

| Requirement | Finding | Status |
|---|---|---|
| Configured key order | Runtime override, then env default key, then pool entries in configured order. Duplicate keys are removed. | Verified by tests |
| `quotaExceeded` / `dailyLimitExceeded` switches key | `isQuotaError` checks `quotaExceeded` and `dailyLimitExceeded`; the failed project is marked `QUOTA_EXHAUSTED` and the next eligible project key is used immediately in the same operation. | Verified by tests |
| Invalid key | `keyInvalid` marks the key `INVALID` and returns an API error. It does not switch keys and is not treated as quota exhaustion. | Verified by tests |
| Non-quota errors | Network, timeout, cancelled and other API errors mark the key `ERROR` (or ignore on abort) and do not trigger failover. | Verified by tests |
| Exhausted keys not repeated | Exhausted state is persisted to localStorage by label/id only; keys return to standby after the Pacific midnight reset. All-exhausted state returns `QUOTA_EXCEEDED` without extra calls. | Verified by tests |
| Key rotation concurrency | Concurrent quota responses are handled; already-attempted keys are tracked per operation and exhausted projects are not re-entered. | Verified by tests |
| Controlled API calls | Searches are cached (30 min result cache, 4 h validation cache), in-flight validations are coalesced, candidates are de-duplicated, and failover is capped at 8 credential attempts per operation. | Verified in source and tests |
| No key exposure | Health status, persisted state and UI use labels/ids only. Tests assert that API key values are not present in status or persisted state. Error/log messages do not include keys. | Verified by tests |

Note: search results can still return an HTTP 403/400 error message in the operator UI, and the key value is never part of it.

## 5. Confirmed Defects and Fixes

1. **QR guest requests never entered the queue.**
   - Cause: event payload field mismatch (`songTitle` read in React vs `song_title` emitted by Rust).
   - Fix: added `parseGuestRequestPayload` which accepts the Rust snake_case payload and camelCase fallbacks, validates the title and 11-character YouTube video ID.
   - Files: `src/guestRequestQueue.ts` (new), `src/App.tsx`.

2. **QR requests were inserted at the front of the queue.**
   - Cause: `setQueue((current) => [newEntry, ...current])`.
   - Fix: append to the end (`[...current, newEntry]`), compute `version` as max+1, use canonical `yt-<videoId>` song identity, valid genre, and skip ineligible/unavailable videos with an operator notice.
   - Files: `src/guestRequestQueue.ts` (new), `src/App.tsx`.

3. **Load-more could stay stuck after a new search started while loading more.**
   - Cause: `youtubeLoadingMore` was only reset in a `finally` block that skipped when the search job id changed.
   - Fix: reset `youtubeLoadingMore` at the start of `handleSearchYouTube`.
   - Files: `src/App.tsx`.

No other confirmed defects were found in search, playback, queue or quota handling. No UI redesign, no new features, no change to External / TV Mode, SQLite or the key rotation strategy.

## 6. Files Modified / Created

| File | Change |
|---|---|
| `src/guestRequestQueue.ts` | New pure helper: guest payload normalization and queue entry builder. |
| `src/App.tsx` | QR listener uses the helper, appends to queue end, skips ineligible videos; resets load-more flag on new search; removed unused `Genre` import. |
| `src/__tests__/guestRequestQueue.test.ts` | New regression tests for QR payload mapping, validation, canonical entry and append order. |
| `ViKara-Wedding-YouTube-Final-Verification-Report.md` | This report. |

## 7. Tests Executed and Actual Results

| Check | Command | Result |
|---|---|---|
| TypeScript typecheck | `npm run typecheck` | Pass (exit 0) |
| Test suite (existing + new) | `npx vitest run` | Pass: 6 files, 46 tests (exit 0). Includes `youtubeFailover.test.ts` (12), `compliance.test.ts` (YouTube compliance suite), and new `guestRequestQueue.test.ts` (5). |
| Production build | `npm run build` | Pass (exit 0). Only the existing chunk-size and dynamic-import warnings. |

No Rust files were changed in this task. The Rust guest server was inspected in source.

## 8. Remaining Runtime Limitations

- The Tauri app was not launched and no real YouTube video was played in this session. Playback lifecycle, auto-next, IFrame errors, and Settings navigation are verified in source and unit tests only.
- QR LAN behaviour was not tested with a real phone. The fix relies on the inspected Rust payload (`song_title`, `youtube_video_id`, `thumbnail_url`, `guest`, `artist`).
- QR search in the Rust backend (`GET /api/search`) uses only the runtime API key saved in `vikara.ytApiKeyOverride.v1`, makes two YouTube Data API calls per search with no caching, and has no quota/key failover. This is existing behaviour and was not changed.
- The guest page calls `GET /api/status`, which the Rust router does not define. In practice a phone browser uses the fetch-based path, so search stays enabled; this was not changed.
- `GET /api/queue` in the Rust server still returns an empty list. This was not changed.
- Real quota exhaustion against Google's API was simulated with mocked responses in tests, not triggered live.
