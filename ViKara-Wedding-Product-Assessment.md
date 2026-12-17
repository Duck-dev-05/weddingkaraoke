# ViKara Wedding — Product Assessment

**Assessment date:** 16 December 2026  
**Purpose:** Product-level review and planning only. No product/source changes are proposed as part of this assessment.

## 1. Executive verdict

**Conditional GO for a rehearsed, connected Windows setup; not yet a verified event-day GO.** The application’s stated core workflow is present: an operator can find and play eligible YouTube karaoke, manage the queue, control an audience-facing welcome/TV presentation, configure playback/display settings, and preserve event data through SQLite and JSON backup/restore. Source review and automated checks found no confirmed P0 defect.

Three items deserve attention before sign-off: confirm the couple identity shown on the stage, protect data entered during a SQLite startup failure, and align the history policy with its written specification. Separately, conduct a venue-equipment rehearsal: YouTube/network access, Windows display behavior, and real audio/video playback have not been verified. The verdict is conditional because the intended couple names and target equipment are unknown—not because an outage or hardware failure was observed.

## 2. Product and scope baseline

ViKara is an operator-led wedding karaoke and presentation application. Its current scope is the YouTube karaoke catalog/player, operator queue, external-TV or desktop presentation, local welcome media, display/audio settings, event history, and backup/restore. QR Guest Portal, Wishes, and Karaoke Registration are retired, not active workflows. Historical audits describing those flows are not evidence of current defects or a reason to restore them.

YouTube search and embedded playback depend on network/service availability. The product does not promise offline karaoke. A local welcome video/default welcome screen is a fallback for the welcome presentation, not an offline song library.

## 3. Current product strengths (source-reviewed)

- Playback sessions distinguish current songs; duplicate completion and stale-session events are guarded. Manual queue advance preserves the current song when no eligible queued song exists. Queue clearing requires confirmation and does not stop the current song.
- Search results and queued songs are eligibility-checked; a player failure is surfaced to the operator and does not silently auto-advance. The audience stage is separate from operator controls and diagnostics.
- Welcome media has validation and failure fallback to the default welcome screen. TV state is re-sent when the display window becomes ready/reopens; display loss is designed not to stop playback in the running app.
- Event data uses SQLite in the desktop runtime, browser storage as a fallback, and JSON backup/restore. Persistence failures are surfaced. Readiness checks report network/API, display/device, and welcome-media status, but do not claim to prove actual playback.
- Audio settings clarify that the selected output is used for the speaker test; YouTube playback uses the Windows default output. The microphone feature is a signal-level test, not live microphone mixing.

These are source-level observations, not guarantees for every deployed PC or service condition.

## 4. Prioritized findings and recommendations

Priority scale: **P0** = critical blocker; **P1** = resolve or explicitly accept before event-day sign-off; **P2** = important quality/consistency improvement; **P3** = optional. Complexity is a rough implementation estimate, not a commitment.

### 4.1 P1 — SQLite startup failure can strand fallback-session changes

- **Current behavior:** If SQLite initialization errors, the app warns that changes are browser-only and continues from local storage. There is no retry/reconciliation flow in the reviewed startup path. On a later launch where SQLite initializes successfully, its snapshot is hydrated into the app and can replace changes made during the fallback session. Backup import is blocked while storage is in an error/checking state; exporting a JSON backup is the practical manual preservation route.
- **Proposed improvement:** Define a recovery path that keeps the two copies from silently diverging: for example, expose retry/diagnostics and ask the operator to export or reconcile fallback data before a recovered SQLite snapshot is applied. Add a regression scenario for failed initialization → event edits → restart with recovered SQLite.
- **Value:** Reduces risk of losing queue, history, settings, or event information during a storage fault.
- **Dependencies / risks:** Decide which store wins when both contain changes; do not blindly merge histories or queues. Test against the actual Tauri/SQLite runtime and report persistence state clearly.
- **Complexity:** M.

### 4.2 P1, conditional — Event identity is not directly editable in the active UI

- **Current behavior:** The TV welcome presentation displays couple names. Empty/default identity resolves to **“Gia Khanh”** and **“Phương Thảo”**. Current Settings screens have no couple-identity editor, and the SQLite identity-save helper has no active UI caller. Importing a backup containing the intended identity can set it, but this is an indirect workaround. Whether the defaults are correct for this wedding is unknown.
- **Proposed improvement:** Before the event, verify the displayed names on the actual stage. For future usability, add a small event-identity editor with preview and persistence (at minimum names; include logo only if it is an approved need). Do not infer that date/venue/room must appear on the TV; the current welcome stage does not display them.
- **Value:** Prevents incorrect or placeholder couple branding on a highly visible audience screen.
- **Dependencies / risks:** Confirm the intended names and any approved branding first. If the defaults already match and a tested backup workflow is acceptable, this is lower priority; avoid expanding into a general event-management feature without user need.
- **Complexity:** M.

### 4.3 P2 — History rules differ between implementation and business logic

- **Current behavior:** The implementation records a song once per playback session when it is replaced directly, advanced to another queued song, or naturally finished (subject to the completion path). It does not apply the documented 15-second threshold to direct replacement/manual advance. The active business-logic document says interrupted/manual songs are recorded only after 15 seconds and describes an empty-queue history side effect that the current queue decision path does not perform. The broader business specification leaves history rules undecided.
- **Proposed improvement:** Make an explicit product decision—e.g. record any started session, or require a minimum play duration for interrupted sessions while always recording natural completion—then align implementation, business logic, and tests. Treat history as a keepsake/record of performance, not an implicit count of every selection, unless that is the agreed policy.
- **Value:** Makes the saved event history predictable and consistent with what operators tell the couple they will receive.
- **Dependencies / risks:** Requires agreement on what counts as “performed”; either policy is defensible. Avoid adding a threshold without covering seek/restart, playback errors, and auto-next.
- **Complexity:** S–M.

### 4.4 P1 operational gate — Venue network and real device behavior remain unverified

- **Current behavior:** The core song path uses YouTube search/API and embedded playback; readiness indicators check useful prerequisites but do not certify that a real song will play on the target PC/region/network, that the TV will remain correctly positioned through hot-plug, or that karaoke audio reaches the intended speakers. No such live-service or physical-device test was performed for this assessment.
- **Proposed improvement:** Rehearse on the intended Windows PC, TV, and speakers, using the venue network if possible. Verify API/search access and several representative eligible videos; exercise pause/seek/next/error, welcome-video fallback, TV open/reconnect, and speaker test plus actual karaoke output. Keep a simple event-day contingency for network/service failure.
- **Value:** Converts important operational dependencies into observed evidence before guests arrive.
- **Dependencies / risks:** Requires access to the actual equipment, venue network or a representative connection, and sample videos. A readiness “pass” alone is not a substitute for this rehearsal. Offline karaoke is not recommended absent a changed product requirement.
- **Complexity:** S (operational rehearsal); M–L if a future product change is approved.

## 5. Explicit NO ACTION / scope guardrails

- **NO ACTION — Do not restore QR Guest Portal, Wishes, or Karaoke Registration** based on stale audits; current scope explicitly retires them and no active need was supplied.
- **NO ACTION — Do not add local/offline karaoke as a default recommendation.** It changes the product/service model and is not needed to complete the stated YouTube workflow; instead, treat connectivity as an operational dependency.
- **NO ACTION — Do not treat passing automated tests as proof of TV, speaker, microphone, or live YouTube operation.** Those require the rehearsal in §4.4.
- **NO ACTION — Do not prioritize code splitting solely from the build warning.** The production bundle is 538.94 kB minified (155.23 kB gzip); no user-visible performance problem was measured. Revisit only if target-machine measurements show a startup/performance issue.

## 6. Readiness and evidence

**Automated checks completed:** `npm run typecheck` passed; `npm test` passed (34 tests); `cargo test --manifest-path src-tauri/Cargo.toml` passed (9 tests); `npm run build` succeeded. The build reports a chunk-size warning and an ineffective dynamic import; neither prevented the build.

**Not verified:** Physical TV/display placement or hot-plug behavior, actual speaker/microphone behavior, venue-network stability, YouTube API/quota/region behavior, and live IFrame playback. No claim of a full application runtime rehearsal is made. Automated tests and build results increase confidence in code consistency, not event-night operation.

## 7. Dependencies and risks to manage

1. **YouTube/network availability:** required for the core karaoke catalog and playback; there is no offline song fallback.
2. **Correct event identity:** current defaults can be visibly wrong if not confirmed; backup import is less direct than an editor.
3. **Persistence fault recovery:** browser fallback is useful for continuity but is not reconciled automatically with a later SQLite snapshot.
4. **Hardware/runtime variability:** Windows/WebView2, display topology, audio routing, codec/autoplay behavior, and YouTube restrictions can differ from source-level expectations.
5. **History expectations:** a keepsake export has value only if “played” has a clear, agreed definition.

## 8. Decisions and pre-event actions

- Confirm whether “Gia Khanh” and “Phương Thảo” are the intended names; display the actual welcome stage and verify. If not, populate the intended identity through an approved backup import before the event.
- Complete the §4.4 rehearsal and document the equipment/network used and any contingency. If it cannot be completed, retain the conditional verdict rather than assuming readiness.
- Decide the intended history rule, then align the implementation/specification before representing the history as a precise record of performances. This is important but not a prerequisite for basic karaoke playback if the history limitation is accepted.
- Decide whether startup-failure reconciliation and a direct identity editor belong in the next product iteration; both are scoped product improvements, not changes made in this assessment.

## 9. Final assessment

**The core product is functionally sufficient for the documented operator-led wedding karaoke workflow, with improvements remaining. No P0 defect is confirmed from the reviewed source and test results.** Event-day sign-off should remain conditional until the intended couple identity is confirmed and a target-equipment/network rehearsal succeeds. The highest-value product follow-ups are SQLite fallback recovery and direct event-identity editing; history-policy alignment is a smaller consistency decision. No source code or business behavior was changed for this assessment.
