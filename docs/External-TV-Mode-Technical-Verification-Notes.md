# ViKara Wedding — External / TV Mode Technical Verification Notes

These notes retain implementation facts, potential inconsistencies, and runtime checks that should not be presented as settled business requirements. Source review is not runtime verification; no tests are claimed here.

## Implementation constraints worth retaining

- **Display mode:** `src/classifyDisplayTopology.ts` selects External / TV Mode only for a valid extended topology; duplicate, PC-only, second-screen-only, and unavailable configurations use Desktop Mode. `src/App.tsx`/`src/externalDisplay.ts` manage TV opening, placement, and recovery. Reopening depends on display settings and whether the operator dismissed the window.
- **State and restart:** `src/App.tsx` stores the active song and playback position in component state, while queue, history, couple information, settings, and display configuration are persisted. Startup checks welcome media. The TV window and active playback are not persisted as a resumable session.
- **TV synchronization:** The app sends presentation state when relevant values change and when the TV window is ready. Progress, completion, and errors return from the stage; playback-session checks reject stale completion/error/progress updates. The TV player ignores a repeated seek sequence, but does not explicitly reject a lower out-of-order sequence. Relevant files: `src/App.tsx`, `src/TvDisplayWindow.tsx`, `src/tvDisplay.ts`, `src/playbackSession.ts`, `src/components/YouTubeStagePlayer.tsx`.
- **Eligibility:** `isSongEligibleForKaraoke()` requires a valid video ID, stored `VALID_KARAOKE` status, IFrame verification, and no failure/revalidation flags. A cached result, if present, must also be valid. When no cached result is present, the predicate can rely on stored song fields rather than forcing a fresh external validation. The queue re-runs this predicate immediately before play. Source: `src/services/youtubeKaraokeService.ts`, `src/App.tsx`.
- **Validation caches:** Search cache is 30 minutes; valid-video validation cache is 4 hours; confirmed restrictions are cached for 24 hours. IFrame error mapping includes `101`/`150` (embedding restricted), `100` (unavailable), `2` (rejected), and `5`/unknown (unverified or technical failure). These are implementation details, not business-facing requirements. Source: `src/services/youtubeKaraokeService.ts`.
- **Welcome video:** Desktop runtime supports a local file path; browser storage uses IndexedDB. The validator accepts supported MP4/MOV/M4V, WebM, or OGV media, requires a nonempty readable file, limits size to 1 GB, checks container/extension compatibility, and attempts first-frame decode. `WelcomeVideoLayer` retries autoplay muted once after `NotAllowedError`; on failure it reports an error and the stage falls back. Source: `src/welcomeMedia.ts`, `src-tauri/src/welcome_media.rs`, `src/components/WelcomeVideoLayer.tsx`, `src/components/TvOverlay.tsx`.
- **Playback error behavior:** An active-video error invalidates its validation, removes it from selectable search results, stops active playback, notifies the operator, and leaves queue contents untouched; this error path does not invoke `Auto Next`. Source: `src/App.tsx`.

## Potential inconsistencies and decisions

1. **Manual Next with an empty queue — confirmed implementation edge case; business decision.** `advanceSong(true)` leaves the current song playing and notifies the operator. Before returning for the empty queue, it records the current song if it has played for at least 15 seconds. If that song later completes naturally, completion can record it again. This path is evident in source; no runtime test is claimed. Decide whether Next with no queued song should continue, stop, or otherwise change the current song, and whether that action belongs in history.
2. **History threshold — implementation detail / business decision.** Manual advancement uses a 15-second threshold; natural completion records the song without that threshold. Confirm whether history should include early skips and define one consistent business policy if needed.
3. **Other duplicate-history races — unverified concern.** Natural completion is guarded once per playback session. Beyond the empty-queue Manual Next path above, no runtime evidence was collected for races between completion events and operator actions. Do not claim additional duplicate paths as confirmed defects without evidence.
4. **Muted autoplay retry — implementation detail / runtime requirement.** One muted retry follows a browser `NotAllowedError`. Confirm the supported WebView autoplay policy and whether silently changing to muted playback is acceptable for an event setup.
5. **Seek ordering — potential robustness issue.** Equal seek sequence values are ignored, but lower values are not explicitly rejected. Verify whether the event transport can reorder updates and decide whether an ordering guard is required.
6. **`vocalOffByDefault` — potential setting inconsistency.** The setting is persisted but has no consumer in the reviewed playback components. Clarify whether it is intended to affect Karaoke vocals, welcome media, or neither; do not infer behavior from the setting name.
7. **Queued-song revalidation — business clarification.** The pre-play check re-evaluates stored eligibility and available cache; it does not guarantee a fresh YouTube request. Decide whether “check again before play” means local eligibility recheck or a fresh external validation.
8. **Audience window close — operational decision.** `TvOverlay` closes the standalone TV window on Escape. This does not stop the main app’s playback, but confirm whether a keyboard close shortcut is acceptable on the audience-facing machine.

## Runtime verification required

- Verify actual monitor hot-plug, topology settling, display placement, playback continuity, and automatic/manual TV reopen behavior on supported Windows hardware.
- Verify welcome-media codecs, file access, autoplay behavior, fallback, and retry on the supported desktop WebView runtime.
- Verify representative YouTube search/API failure, quota/network/rights restrictions, embed restrictions, and playback failures against the deployed configuration. Source code cannot establish third-party availability.
- Confirm audience-stage appearance and any YouTube-provided overlays on the deployed screen and resolution.
- Validate the unresolved cases above if a business decision or observed defect requires it. No scenario in these notes is claimed as runtime-tested.

## Source references

- Presentation and queue: `src/App.tsx`
- Display topology/window: `src/classifyDisplayTopology.ts`, `src/externalDisplay.ts`, `src/TvDisplayWindow.tsx`
- Audience stage: `src/components/TvOverlay.tsx`
- Welcome media: `src/welcomeMedia.ts`, `src/welcomeMediaCheck.ts`, `src-tauri/src/welcome_media.rs`, `src/components/WelcomeVideoLayer.tsx`
- YouTube eligibility/player: `src/services/youtubeKaraokeService.ts`, `src/services/youtubeIframeProbe.ts`, `src/components/YouTubeStagePlayer.tsx`
- Playback session guards: `src/playbackSession.ts`, `src/tvDisplay.ts`
