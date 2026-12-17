# ViKara Wedding — Repository Cleanup Report

Date: 2026-12-16
Scope: Markdown documentation audit, dead source-code cleanup, unused CSS cleanup, and verification.
This was a cleanup-only task. No application behavior, business rule, database schema, migration, or persistence behavior was changed.

## 1. Markdown Documentation Audit

### Reviewed files (21 total: 16 `.md` / 0 `.mdx`)

| File | Classification | Action | Reason |
|---|---|---|---|
| `README.md` | Current authoritative documentation | Retained | Current product scope, features, and run/test commands. |
| `ROADMAP.md` | Current authoritative documentation | Retained | Current retained scope after QR/Wishes/Registration retirement. |
| `docs/BUSINESS_SCOPE_REVIEW.md` | Authoritative product scope review | Retained | Product scope inventory, dependency analysis, and recommendations. |
| `docs/EXTERNAL_TV_MODE_BUSINESS_LOGIC.md` | Current authoritative Business Specification | Retained | Most complete, source-verified External/TV Mode baseline behavior and acceptance criteria. |
| `docs/External-TV-Mode-Technical-Verification-Notes.md` | Useful technical documentation | Retained | Implementation facts, unresolved decisions, and runtime verification checklist. |
| `docs/YOUTUBE_OPTIMIZATION_ENGINE_BUSINESS_LOGIC.md` | Useful technical documentation | Retained | YouTube engine architecture, cache/quota/failover behavior, and historical audit baseline. |
| `docs/PROJECT_AUDIT_AND_IMPROVEMENTS.md` | Historical implementation report | Retained | Marked historical; contains earlier audit findings and local SQLite verification note. |
| `docs/PHASE1_CORE_STABILIZATION_AUDIT.md` | Historical implementation report | Retained | Detailed historical findings, risk register, and remediation record. |
| `docs/MISSING_FUNCTIONS_SPEC.md` | Historical implementation report (marked superseded proposal) | Retained | Explicitly labelled historical; records original proposal scope and decisions. |
| `ViKara-Wedding-Product-Assessment.md` | Current product assessment / historical evidence | Retained | Product-level findings, operational risks, and pre-event actions. |
| `ViKara-Wedding-Dead-Code-Removal-Report.md` | Historical implementation report | Retained | Records previously removed QR request service and DB compatibility changes. |
| `ViKara-Wedding-QR-Display-Report.md` | Historical implementation report | Retained | Records QR display design, error handling, and real-device verification list. |
| `ViKara-Wedding-QR-Lifecycle-Fix-Report.md` | Historical implementation report | Retained | Records guest server lifecycle fix and remaining runtime limitations. |
| `ViKara-Wedding-Startup-UI-Fix-Report.md` | Historical implementation report | Retained | Records QR startup auto-display root cause and startup behavior fix. |
| `ViKara-Wedding-Startup-Workflow-Fix-Report.md` | Historical implementation report | Retained | Records recovery-marker auto-navigation root cause and startup workflow fix. |
| `ViKara-Wedding-YouTube-Final-Verification-Report.md` | Historical verification report | Retained | Evidence of search/playback/queue/quota verification and fixed defects. |
| `INSPECTION_REPORT.md` | Temporary AI-generated inspection note | Removed | Temporary one-off API-key configuration inspection. Current credential/failover behavior is covered by `docs/YOUTUBE_OPTIMIZATION_ENGINE_BUSINESS_LOGIC.md`, `ViKara-Wedding-YouTube-Final-Verification-Report.md`, and existing tests. |
| `ViKara-Wedding-QR-Guest-Request-Report.md` | Duplicate/outdated implementation report | Removed | Overlaps strongly with the QR Integration and Lifecycle reports. Contains outdated statements (prepended QR queue entries, `/api/queue`, wrong guest page path) that are corrected by later reports and the Final Verification Report. |
| `ViKara-Wedding-QR-Integration-Report.md` | Duplicate/outdated implementation report | Removed | Duplicates the QR Guest Request implementation report and repeats outdated `/api/queue` and queue-order claims. Superseded by the Lifecycle Fix Report and Final Verification Report. |
| `docs/External-TV-Mode-Business-Specification.md` | Superseded duplicate documentation | Removed | Earlier External/TV business specification. Superseded by the more complete, source-verified `docs/EXTERNAL_TV_MODE_BUSINESS_LOGIC.md`; unique acceptance/roles content is already represented there. |
| `docs/PROJECT_NEXT_STEPS.md` | Superseded historical snapshot | Removed | Earlier "Done" checklist that duplicates other audits and references removed/retired implementation files. Current scope is in `README.md` and `ROADMAP.md`. |

### Consolidation

No new consolidated document was created. The duplicate External/TV specification was removed because the authoritative source-verified specification was clear. History and risk evidence needed for Windows/TV/YouTube verification were preserved in the retained reports.

### Documentation link check

A local Markdown link scan found **0 broken local links** in the retained Markdown files.

## 2. Source Code Cleanup

### Confirmed dead files removed

| File | Evidence | Reason |
|---|---|---|
| `src/components/DesktopStageWorkspace.tsx` | Only contained a re-export of `DesktopKaraokePage` / `DesktopLibraryTab`; no imports or references anywhere in the repository (including dynamic imports, routes, Tauri IPC, or tests). | Unreferenced wrapper file. `DesktopKaraokePage` is imported directly by `DesktopModeShell.tsx`. |

### Confirmed dead code removed

| Location | Removed item | Evidence |
|---|---|---|
| `src/data.ts` | `export` keyword on `EMPTY_COUPLE` (constant itself retained) | Only used internally to build `DEFAULT_COUPLE`; no external imports. |
| `src/utils.ts` | `formatDisplayDate()` | Zero references in source or tests. |
| `src/utils.ts` | `validateCoupleIdentityInput()` and its private `CONTROL_CHARS_RE` | Zero references in source or tests; leftover from removed identity editor workflow. |
| `src/persistenceRecovery.ts` | `PersistenceState` type | Zero references in source or tests. |
| `src/persistenceRecovery.ts` | `hasStoredEventSnapshot()` | Zero references in source or tests. |
| `src/desktop/DesktopModeShell.tsx` | Unused `qrCodeSize?: number` prop declaration | Never passed or destructured; `QrCodeDisplay` size is fixed by the JSX call. |
| `src/types.ts` | `IncomingGuestSongRequestPayload` interface | Zero references in source or tests; legacy leftover. |

No imports, route registrations, Tauri command names, event names, or IPC wiring were changed.

### Unused CSS selectors removed

Audited every class selector in `src/styles/*.css` against all `.ts`, `.tsx`, and `src-tauri/guest_page.html` files. Removed rule blocks for classes with no static or dynamic usage:

- `src/styles/karaoke.css`: removed 27 obsolete selector groups (`ext-pagination`, `ext-page-*`, `ext-mode-badge`, `ext-tone-*`, `ext-stage-preview`, `ext-preview-*`, `ext-k-*`, `stage-youtube-layer`, `stage-wrap`, `stage-shade`, `song-yt-thumb`, `ext-now-error-box`, `dsk-welcome-rings`, etc.).
- `src/styles/layout.css`: removed 5 obsolete selector groups (`sidebar-motto`, `sidebar-rule`, `ext-couple-pill`, `ext-couple-row`, `is-names`). Also corrected the stale file header comment that mentioned the removed `Bottom ActionBar`.
- `src/styles/settings.css`: removed 23 obsolete selector groups (`tv-cast-*`, `cast-*`, `field-select`, `lyric-size-*`, `tv-preview-*`, `settings-device-*`, `stacked-fields-row`, `identity-*`, `is-invalid`, `field-error`).
- `src/styles/tokens.css`: removed 8 obsolete selector groups (`text-link`, `count-pill`, `badge-*`, `field-select`, `field-textarea`, `initial-avatar`).
- `src/styles/tv.css`: removed 16 obsolete selector groups (`tv-couple-*`, `tv-eyebrow`, `tv-welcome-eyebrow`, `tv-taper-line`, `tv-mini-heart-ornament`, `tv-orn-wing`, `tv-footer-*`, `tv-room-badge-inline`, `tv-bottom-icon`, `tv-sparkle-icon`, `tv-ktv-room`).

Retained dynamic class selectors that a simple literal scan could flag but are generated at runtime:

- `is-loading`, `is-transitioning` — generated by `` `dsk-live-pill is-${playerState}` `` in `DesktopKaraokePage.tsx`.
- `tv-mode-karaoke` — generated by `` `tv-overlay tv-mode-${mode}` `` in `TvOverlay.tsx`.

`src/styles/desktop.css` had no unused selectors.

### Dependencies removed

None. Audited `package.json` dependencies/devDependencies and `src-tauri/Cargo.toml`; all remaining dependencies are in active use. No package files were changed.

## 3. Files Deliberately Retained

### Retained for compatibility or uncertain runtime/legacy usage

These are **not** claimed as active product workflows. They were kept because the task requires preserving database compatibility, historical behavior, or because usage depends on legacy persisted data:

- `src/db.ts` legacy music-request API: `saveWeddingIdentity`, `resetWeddingEventData`, `retryDatabaseInitialization`, `isDatabaseAvailable`, `AtomicApproveParams`, `AtomicApproveResult`, `listMusicRequestsFromDb`, `insertMusicRequestToDb`, `updateMusicRequestResolutionInDb`, `approveMusicRequestInDb`, `rejectMusicRequestInDb`.
  - Active UI does not call these music-request functions, but they are exported, covered by `src/__tests__/a3Reliability.test.ts`, and operate on legacy SQLite tables. Removing them would touch legacy persistence/compatibility surface, so they are retained pending a separate compatibility cleanup decision.
- Legacy `MusicRequest` / `MusicRequestStatus` / `MusicRequestValidationStatus` types in `src/types.ts` (required by the retained DB API).
- `src-tauri/migrations/001_init.sql` and legacy tables (`wishes`, `tv_wishes`, `music_requests`, etc.). No schema or migration was changed.
- Active source files not proven dead: all remaining components, pages, hooks, services, Tauri modules, tests, assets, fonts, and CSS.
- Historical documentation listed in Section 1 that records earlier decisions and verification evidence.

No code with uncertain active runtime usage was deleted.

## 4. Verification Results

| Check | Command | Result |
|---|---|---|
| TypeScript typecheck | `npm run typecheck` | Pass (exit 0) |
| Frontend tests | `npx vitest run` | Pass — 6 files, 47 tests (exit 0) |
| Production build | `npm run build` | Pass (exit 0); only existing chunk-size and ineffective dynamic-import warnings |
| Rust tests | `cargo test --manifest-path src-tauri/Cargo.toml` | Pass — 33 tests (exit 0) |
| Documentation links | Local Markdown link scan | 0 broken local links |
| CSS audit after cleanup | Class scan vs source/guest page | Only 3 dynamic classes remain (`is-loading`, `is-transitioning`, `tv-mode-karaoke`) |

Additional checks:

- No broken imports or missing TypeScript modules (typecheck/build pass).
- No route, Tauri IPC, event name, or asset reference changes were made.
- No database schema or migration changes.
- Git diff was not available because the workspace has no `.git` directory. Changes are limited to the files listed in this report.

The Windows/Tauri application was not launched, and no phone/QR, HDMI/TV, or live YouTube API runtime test was performed for this cleanup.

## 5. Remaining Cleanup Candidates (Not Removed)

1. **Legacy DB music-request API and legacy request types** in `src/db.ts` / `src/types.ts` — appear unused by active UI but retained for compatibility and existing tests. Requires a compatibility plan and confirmation that installed databases/backups do not depend on the API layer.
2. **Legacy SQLite tables/columns** in `src-tauri/migrations/001_init.sql` — explicitly protected by task rules; do not remove without a migration/compatibility plan.
3. **Older historical documents** (`docs/MISSING_FUNCTIONS_SPEC.md`, `docs/PROJECT_AUDIT_AND_IMPROVEMENTS.md`, `docs/PHASE1_CORE_STABILIZATION_AUDIT.md`, older QR/Startup fix reports) — retained as historical evidence. They can be moved to an archive folder in a later documentation task if the team no longer needs them at the root/docs level.
4. **Stale metadata text**: `index.html` meta description still mentions guest wishes (`lời chúc từ khách mời`). Not changed in this cleanup because it is outside the Markdown/source cleanup scope; update in a content-only follow-up if desired.
5. **Outdated statements in historical reports**: some retained historical reports describe issues fixed later (for example, QR backend limitations in `ViKara-Wedding-YouTube-Final-Verification-Report.md` were addressed by subsequent guest YouTube backend work). They are retained as dated evidence, not current requirements.
