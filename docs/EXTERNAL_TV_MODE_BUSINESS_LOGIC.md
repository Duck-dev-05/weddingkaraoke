# ViKara Wedding — External / TV Mode Business Specification

This document records the current source-verified business behavior of the operator workspace and audience-facing TV presentation. It is a baseline specification, not a request for new behavior. “Operator” and “Audience” describe use of different screens; they are not authenticated application accounts or enforced security roles.

## 1. Business Overview

ViKara provides an operator workspace and a presentation surface for wedding guests. The operator can manage karaoke and display settings while the audience sees the stage presentation.

- **Desktop Mode** is used when an independent extended display is not available, including PC-only, duplicated, second-screen-only, disconnected, or unavailable topologies.
- **External / TV Mode** is selected for a valid extended-display topology. The TV stage opens on the selected external monitor when automatic opening is enabled; otherwise the operator can open it manually.
- The presentation has two visible content modes: **Welcome** (welcome video or the default stage screen) and **Karaoke** (eligible YouTube karaoke playback). Settings are operator workspace views, not audience presentation states.
- The active song and playback position are in-memory state. The queue, history, couple information, settings, and display configuration use persistence; active playback and the TV window are not restored as a saved session on application restart.

Implementation references: `src/classifyDisplayTopology.ts`, `src/externalDisplay.ts`, `src/App.tsx`.

## 2. Presentation Lifecycle

1. **Startup / Welcome:** With no eligible active song, the TV presents a valid configured welcome video or the default welcome screen. An invalid or unavailable video falls back to the default screen.
2. **Welcome → Karaoke:** Operator selection of an eligible song starts a new playback session at the beginning. Selecting the song already playing toggles play/pause instead. Starting a different song removes that song from the queue if present; the previous song is added to history when it has played for at least 15 seconds.
3. **During Karaoke:** The operator can pause/resume, seek, adjust volume, select or advance songs, and manage the queue. Changing the active song starts a new playback session. Pitch resets on a new song unless the keep-pitch setting is enabled.
4. **Natural song completion:** With `autoNext` enabled, the next eligible queued song starts. If no eligible entry remains, the queue and active song are cleared and presentation returns to Welcome. With `autoNext` disabled, the active song is cleared and the queue remains available for manual selection or advancement.
5. **Manual Next:** The next eligible queued song starts and the previous song is recorded to history if it played for at least 15 seconds. If the queue is empty, the operator is notified; the current song is not stopped. The history threshold check occurs before the empty-queue check, so pressing Next with an empty queue after 15 seconds can record the still-playing song; natural completion may record it again.
6. **Queue clearing:** Clearing requires confirmation and removes queued entries only. It does not stop the current song or record that song to history. If playback later completes, normal completion behavior applies.
7. **Operator Settings:** Navigating to Settings does not itself end playback. The TV presentation remains governed by the current playback and welcome-media state.

Playback errors are not natural completion: see **Error Handling & Recovery**. The `autoNext` setting does not make a failed player automatically advance.

Implementation references: `src/App.tsx` (`playSongNow`, `playFromQueue`, `advanceSong`, `handleYouTubeEnded`, `clearQueue`).

## 3. Welcome Media

- With no configured/available welcome media, the TV shows the bundled `/stage.jpg` background, couple names, configured logo (or default ViKara branding), greeting, supporting message, clock, and “Thank You!” signature. The TV welcome screen does not show the couple’s date, venue, hall, or room.
- With valid welcome media, the video replaces the default stage background and welcome text; the stage header/logo, status, and clock remain. The “Thank You!” signature is not shown over the video.
- The video starts at the beginning and loops continuously. An `ended` handler is a safety restart for the same video element; normal completion is not a transition to the karaoke-ready screen.
- The player uses the application playback volume and mute state. Selecting a song stops and releases the welcome video before Karaoke takes over.
- Supported configuration storage is a local file path in the desktop runtime or a video blob in IndexedDB. Validation requires a readable, non-empty file no larger than 1 GB, a supported MP4/MOV/M4V, WebM, or OGV container matching its extension, and successful first-frame decode in the runtime player. Validation is asynchronous.
- If the file is missing, invalid, unsupported, or fails during playback, the TV falls back to the default welcome screen and the saved configuration is not silently deleted. An autoplay `NotAllowedError` gets one muted-play attempt. After runtime playback failure the same configuration is not automatically retried; a manual re-check or configuration change permits retry.

Implementation references: `src/welcomeMedia.ts`, `src-tauri/src/welcome_media.rs`, `src/components/WelcomeVideoLayer.tsx`, `src/components/TvOverlay.tsx`.

## 4. Karaoke Lifecycle

- Only a song accepted by the eligibility predicate in Section 5 can be selected, queued, or played. Queue insertion rejects an ineligible song, a duplicate queued song, or the current song. Playing a queue entry rechecks eligibility and drops that entry if it is ineligible at that time. The operator’s Now Playing area shows the selected song’s title, artist, and artwork.
- Playing a queued entry removes it from the queue and makes its requester the current singer. Queue order can be reordered or entries removed; clearing the queue requires confirmation.
- Pause/resume continues the current song. Seeking is clamped to a non-negative time. New song sessions reset time to zero; a remounted player may be initialized at the current time to recover within the same session.
- On natural completion, the `autoNext` outcomes are defined in Section 2. A manually advanced song is recorded to history only after 15 seconds; a naturally completed song is recorded on completion regardless of that threshold.
- Search failures are shown to the operator. Search results, queue contents, and active playback are distinct: a player failure does not silently substitute a different song or automatically advance the queue. Actual mute state is a separate in-memory playback setting.

Implementation references: `src/App.tsx`, `src/components/TvControlWorkspace.tsx`, `src/components/YouTubeStagePlayer.tsx`.

## 5. YouTube Eligibility & Validation

Eligibility is deliberately strict: a YouTube song must have a syntactically valid video ID, song status `VALID_KARAOKE`, official IFrame playback verification, and no failure/revalidation flag. If a validation-state field is present, it must also be `VALID_KARAOKE`; a currently cached validation, when present, must pass the same checks. Pending, invalid, unverified, expired, and other non-valid results are not eligible. When no cached result is present, the predicate relies on the song’s stored validation fields; a previously stored `VALID_KARAOKE` song can therefore still pass the predicate without a new probe at that moment. This is the implemented fallback, not a separate claim that persisted validation can never expire.

Validation combines YouTube metadata/content classification with an official IFrame playback probe. Content classified as non-karaoke, embedding-restricted, unavailable, rejected, or unverified is excluded from selectable results. Missing API access, network errors, or inability to establish eligibility must not be treated as proof that a song is playable. Search results may be served from a 30-minute cache; valid validation results are cached for 4 hours and confirmed restrictions for 24 hours. Cached search results do not waive the eligibility predicate, and playback still depends on YouTube availability.

During playback, IFrame error codes map as follows: `101`/`150` → embedding restricted; `100` → unavailable; `2` → rejected; `5` and unknown/initialization errors → unverified/technical failure. An error for the active video/session invalidates cached validation for that video, removes it from search results, marks the active song as failed/ineligible, stops playback, and shows an operator-only diagnostic. The queue is not automatically advanced or rewritten by this error handler; normal eligibility checks apply if an operator later attempts to play an affected entry.

Implementation references: `src/services/youtubeKaraokeService.ts`, `src/services/youtubeIframeProbe.ts`, `src/components/YouTubeStagePlayer.tsx`, `src/App.tsx`.

## 6. Desktop-to-TV Synchronization

- In the desktop runtime, display topology is scanned at startup, on display-change events, and periodically. The display manager rechecks after topology-change settling delays. Only a valid extended topology selects External / TV Mode; other classified topologies select Desktop Mode.
- When a display is disconnected or the topology ceases to be valid extended mode, the TV window closes and the operator workspace continues on the computer. Playback state is retained in the running app. On reconnection, automatic opening depends on the configured `autoOpen` setting and whether the operator dismissed the TV; the operator can reopen it manually.
- The operator app sends the latest presentation state to the TV when the TV reports ready and when relevant state changes. Playback progress, completion, and errors return from the TV player with a playback-session ID. Operator seek requests are carried in presentation state with an increasing sequence number.
- Session IDs reject stale progress/error/completion events from earlier songs; completion is handled once per session. The player avoids applying a seek request with the same sequence number it already handled, but source code does not explicitly reject a lower, out-of-order sequence. The current app state is re-emitted when the TV window becomes ready/reopens. A TV window remount may initialize the player at the current position for the same active session.
- Closing the TV window does not itself clear the current song or stop playback. The current song and position are not persisted across an application restart.

Implementation references: `src/App.tsx`, `src/TvDisplayWindow.tsx`, `src/tvDisplay.ts`, `src/playbackSession.ts`, `src/externalDisplay.ts`.

## 7. Business Roles & Permissions

These are screen responsibilities in the current application, not account-level access controls.

**Operator — operator workstation**
- Controls playback (play/pause, seek, next/restart), search and result selection, queue add/reorder/remove/clear, volume/mute and pitch, settings, history, and display selection/open/close/fullscreen management.
- Receives validation and playback diagnostics. Clearing the queue requires confirmation.
- Search, queue-management, settings, and diagnostic controls belong to the operator workspace; they are not part of the standalone audience stage.

**Audience — standalone TV stage**
- Views the welcome presentation or YouTube karaoke playback. The stage may display playback status/progress/time, the next queued song/requester, and a brief queued-song notification; the welcome view displays couple names and configured/default branding. YouTube-supplied playback imagery/overlays are platform content.
- Does not receive the operator workspace’s search, queue-management, settings, history, internal validation reasons/IDs, session IDs, API details, or diagnostics as stage UI. The standalone stage has no operator volume, seek, queue, or settings controls.
- The standalone stage has an Escape-key handler that closes the TV window. This is existing window behavior, not a login or permission boundary; closing the TV window does not itself stop playback in the running app.

Implementation references: `src/components/TvOverlay.tsx`, `src/TvDisplayWindow.tsx`, `src/components/TvControlWorkspace.tsx`, `src/App.tsx`.

## 8. Error Handling & Recovery

### Confirmed behavior

- **Welcome media unavailable or playback failure:** Use the default welcome presentation, keep saved configuration unchanged, notify the operator, and do not automatically retry a runtime-failed configuration. Manual re-check/configuration change is the retry path.
- **YouTube search/API failure:** Show the search error in the operator workspace. Fresh cached results may be available; unavailable network/API access does not make unverified videos eligible.
- **YouTube player failure:** Ignore stale-session errors; for an error on the active video stop playback, invalidate the failed ID, remove it from search results, retain the queue as-is, and notify the operator. No automatic next-song behavior is invoked by this error handler.
- **Display loss/topology change:** Re-scan and return to Desktop Mode when extended display is no longer valid. Running playback state remains in the app; a returning TV receives the latest state when ready.
- **Application restart:** Persistent event data (including queue, history, settings, couple information, and welcome-media configuration) is restored through application storage. The active song/time and TV window are not a saved playback session; welcome media is checked again at startup.

### Runtime verification still required

Source review does not establish behavior on every deployed machine or external service. Verify with the supported desktop/WebView2 build and actual equipment before treating these as runtime guarantees:

- Monitor hot-plug, Windows topology settling, selected-monitor placement, and continuity of audible playback during disconnect/reconnect.
- Welcome-media decode/autoplay fallback for the codecs and autoplay policies present on supported machines.
- Whether event transport can deliver seek requests out of order; no lower-sequence guard is present in the player.
- Default mute intent: `vocalOffByDefault` is persisted but has no consumer in the reviewed playback components; verify intended behavior before treating it as a welcome/Karaoke mute requirement.
- YouTube API availability, regional/rights restrictions, quota/network failures, and real IFrame error behavior for representative videos.
- TV visual appearance when YouTube supplies its own playback overlays. Source-reviewed application chrome is described in Section 7; third-party rendered content can vary.

No runtime test results are asserted by this specification.

## 9. Acceptance Criteria

These are verifiable baseline scenarios, not a record of tests already run.

1. With no welcome media, the stage shows the default welcome presentation; with valid welcome media, it replaces the welcome background/text and loops without transitioning at the video end.
2. Missing, invalid, undecodable, or runtime-failed welcome media falls back to the default welcome screen, preserves the saved configuration, and follows the documented manual-retry rule.
3. Selecting an eligible song stops welcome playback, starts Karaoke at the beginning, and updates the TV stage; selecting the same current song toggles play/pause.
4. Songs rejected by the eligibility predicate cannot be selected or queued; a queue entry failing that predicate at play time is removed rather than played.
5. Natural song completion with `autoNext` on starts the next eligible queued song; with it off, playback stops while the queue remains. With no eligible next entry, the active song clears and Welcome returns.
6. Manual Next with an empty queue notifies the operator and does not stop the current song; after 15 seconds it may still write a history entry before returning. Clearing the queue requires confirmation, removes waiting songs, and does not stop the current song.
7. An active YouTube playback error stops the failed playback, updates validation/removes the search result, retains queue contents without auto-advancing, and shows a diagnostic only to the operator.
8. The standalone audience stage exposes presentation/playback information only, not operator search, queue controls, settings, or diagnostics. Escape closes the TV window without clearing playback state.
9. Valid extended-display topology opens or positions the TV according to configuration; other topologies use Desktop Mode. Disconnect/reconnect delivers the latest in-memory state when the TV becomes ready, subject to the runtime checks in Section 8.
10. Progress, completion, and error events from an earlier playback session do not update or advance the current session. A duplicate seek sequence is not re-applied; delivery ordering for distinct sequence values is runtime verification because lower values are not explicitly rejected.
11. Restart restores persistent event data and rechecks welcome media, but does not claim to resume the previously active song or restore the TV window.
