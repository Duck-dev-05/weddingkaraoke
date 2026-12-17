# YouTube Optimization Engine — Business Logic Documentation & Comprehensive Audit

## 1. Objective

This document records the YouTube Optimization Engine behavior in ViKara Wedding, including a verified implementation update for quota-aware API key failover. Sections 4 and 6 describe the current key-pool behavior; Sections 8–14 retain the original baseline audit and gap inventory, which predates this failover implementation.

**Important:** Treat statements in the baseline audit (especially claims that the engine has no key pool or automatic failover) as historical, not current. Current behavior is documented in Sections 4 and 6.

---

## 2. Engine Overview

### 2.1 Purpose and Responsibilities

The YouTube Optimization Engine powers the karaoke search and validation workflow for ViKara Wedding. Its responsibilities include:

- **Search retrieval**: Query YouTube Data API `search.list` to find candidate videos matching user keywords.
- **Deduplication**: Remove duplicate video IDs before validation to minimize quota consumption.
- **Metadata validation**: Batch-validate candidate videos via YouTube Data API `videos.list` (part=snippet,contentDetails,status) to confirm embeddability, availability, privacy, age-restriction, and geographic region.
- **Strict Karaoke classification**: Apply multi-signal classification (`classifyKaraokeContent`) to determine if a video is genuinely a Karaoke version, excluding Official Audio, Music Videos, Live streams, ordinary covers, Shorts, tutorials, and unrelated instrumentals.
- **IFrame embeddability verification**: Probe candidate videos via the official YouTube IFrame Player API to confirm actual embedded playback works (`probeYouTubeIframeEmbeddabilityBatch`).
- **Search relevance**: Verify candidate videos match the requested song and artist using `evaluateSearchRelevance`.
- **Result ranking**: Rank validated candidates by combined relevance score + karaoke confidence.
- **Cache management**: Cache search results (30-minute TTL) and validation results (4-hour TTL for VALID_KARAOKE, 24-hour for confirmed restrictions) in browser localStorage.
- **Quota monitoring**: Track API request counts and surface health/status including quota-exceeded state.
- **Key management**: Support runtime API key override (localStorage) and environment variable fallback.
- **Error handling**: Fail closed on quota exhaustion, network timeout, missing API key, and other errors — never return unverified results.

### 2.2 Main Architectural Components

| Component | File | Role |
|---|---|---|
| `src/youtube.ts` | Facade — re-exports all public APIs from `youtubeKaraokeService.ts` |
| `src/services/youtubeKaraokeService.ts` | Core engine — search, validation, classification, caching, quota/error handling |
| `src/services/youtubeIframeProbe.ts` | Official YouTube IFrame Player API probe — verifies actual embedded playback |
| `src/types.ts` | Type definitions — Song, validation states, error kinds, eligibility classes |
| `src/App.tsx` | App-level search trigger — initial startup search, load-more pagination, `searchController` |
| `src/components/TvControlWorkspace.tsx` | TV control component — calls `searchYouTubeSongs`, `loadMoreYouTube`, eligibility checks |
| `src/desktop/DesktopKaraokePage.tsx` | Desktop karaoke page — same search APIs |
| `src/components/PreEventReadinessCard.tsx` | Pre-event readiness — displays YouTube API health status |
| `src/desktop/DesktopSettingsPage.tsx` | Settings — allows operator to set runtime API key override |
| `src/youtubeCompliance.tests.ts` | Compliance tests — verify quota exhaustion, timeout, search behavior |

### 2.3 Input and Output

**Input** (via `searchYouTubeSongs` options):
- `query`: Search keywords (e.g., "nhạc đám cưới")
- `expectedArtist`: Optional artist filter
- `karaokeOnly`: Boolean, defaults true — when true and query has no karaoke hint, appends "karaoke" to query
- `maxResults`: Number, defaults 25, clamped [10, 50]
- `pageToken`: Pagination token from previous results
- `signal`: AbortSignal for cancellation
- `apiKey`: Optional override; otherwise runtime localStorage key, legacy `VITE_YOUTUBE_API_KEY`, then the configured environment pool
- `iframeProbe`: Custom IFrame probe function
- `probeTimeoutMs`: Probe timeout in ms
- `probeConcurrency`: Max concurrent IFrame probes
- `onPartialResult`: Progressive result callback

**Output** (`YouTubeSearchResult`):
- `songs`: Array of `Song` objects, each with `youtubeVideoId`, `youtubeValidationStatus`, `youtubeIframeVerified`, and other validation metadata
- `nextPageToken`: Token for pagination (may be undefined if no more results)
- `metrics`: `YouTubeSearchMetrics` with `searchLatencyMs`, `validationLatencyMs`, `timeToFirstValidMs`, `cacheHits`, `cacheMisses`, `apiRequests`

### 2.4 Data Flow

```text
User enters search query
        │
        ▼
hydrateSearchCache() — check localStorage cache (30-min TTL)
        │
        ├─ If cache hit → return cached results, update metrics, done
        │
        └─ If cache miss → proceed
              │
              ▼
normalize query, optionally append "karaoke"
        │
        ▼
build cacheKey from query+artist+maxResults+pageToken
        │
        ▼
check searchCache Map → if fresh cached result → return, persist metrics
        │
        ▼
fetchYouTubeDataAPI search.list (GET /search)
        │
        ▼
deduplicate candidate video IDs
        │
        ▼
batch validate via validateYouTubeVideos() → YouTube Data API videos.list
        │
        ▼
filter to VALID_KARAOKE + relevance match via evaluateSearchRelevance()
        │
        ▼
parallel IFrame probe (probeYouTubeIframeEmbeddabilityBatch) for uncached candidates
        │
        ▼
rank by relevanceScore * 0.65 + karaokeConfidence * 0.35
        │
        ▼
return songs with youtubeValidationStatus === "VALID_KARAOKE" AND youtubeIframeVerified === true
        │
        ▼
persistSearchCache() → store in localStorage
```

### 2.5 Dependencies and Component Interactions

- **`fetchWithTimeout`**: Wraps `fetch()` with AbortController + timeout. Used for all external API calls.
- **`AbortController`**: Coordinated cancellation — `createBackgroundKaraokeSearchController()` aborts previous search when a new one starts. Ensures older responses never overwrite newer results.
- **`lastApiErrorStatus`**: Module-level state that records the most recent API error (quota exceeded or API error, within last 30 min). Consumed by `getYouTubeApiHealthStatus()`.
- **`searchCache` / `validationCache`**: Maps persisted in browser `localStorage` with TTL-based expiry.
- **`inFlightValidations`**: Map of videoId → Promise<YouTubeVideoValidationResult> to coalesce concurrent in-flight validations.
- **`metricsStore`**: Accumulates latency samples and request counts; exposed via `getYouTubeValidationMetrics()`.
- **`getYouTubeApiKey()`**: Returns runtime override (localStorage) or env variable. `getConfiguredYouTubeApiKeySource()` reports "runtime"/"env"/"none".
- **`classifyKaraokeContent()`**: Multi-signal classification with strong exclusion patterns, duration checks, live broadcast exclusion, Topic channel exclusion, and explicit Karaoke presentation detection.

---

## 3. YouTube API Quota Management

### 3.1 API Operations and Quota Consumption

| Operation | API Endpoint | Quota Cost |
|---|---|---|
| `search.list` | `GET https://www.googleapis.com/youtube/v3/search` | 100 units per request |
| `videos.list` | `GET https://www.googleapis.com/youtube/v3/videos` | 1 unit per video (part=snapshot) |
| IFrame Player API probe | Embedded browser probe | No Data API quota (separate infrastructure) |

The engine primarily consumes quota from `search.list` and `videos.list`.

### 3.2 Quota Usage Monitoring and Estimation

- **`metricsStore`** tracks:
  - `searchApiRequests`: Incremented once per `search.list` call
  - `videosApiRequests`: Incremented per batch of `videos.list` calls (chunked 50 IDs per request)
  - `iframeProbeRequests`: Incremented per IFrame probe (configurable concurrency)
  - Latency samples (`searchApiSamples`, `metadataValidationSamples`, `iframeProbeSamples`, `searchToFirstValidSamples`)
  - `cacheHits` / `cacheMisses`: Cache effectiveness metrics
  - `validatedTotal`, `validCount`, `failedCount`, `failureRate`, `validationThroughputPerSec`

- **`getYouTubeValidationMetrics()`**: Returns a snapshot of all the above, enabling operators to monitor quota consumption in real-time.

- **Cache hit rate**: `cacheHits / (cacheHits + cacheMisses)` — when >0, no `search.list` or `videos.list` call is needed for cached queries.

### 3.3 Minimizing Unnecessary API Requests

**Search result caching** (Section 7.1 of the source):
- `SEARCH_CACHE_TTL_MS = 30 * 60 * 1000` (30 minutes)
- `SEARCH_CACHE_MAX_ENTRIES = 60`
- Persisted to `vikara.ytSearchCache.v4` in localStorage
- On cache hit: returns cached `YouTubeSearchResult` with zero additional API requests, updates `cacheHits` metric
- On cache miss: proceeds to API calls, then persists result

**Search result reuse** within same session:
- The `BackgroundKaraokeSearchController` uses `AbortController` — if a new search starts, the previous one is aborted. This prevents duplicate concurrent requests for the same query.
- `inFlightValidations` Map coalesces concurrent validations of the same video ID, sending a single `videos.list` request instead of one per caller.

**Pagination**:
- `maxResults` clamped to [10, 50]
- `pageToken` passed through from previous results
- Load-more in App.tsx checks `youtubeLoadingMore` and `getLatestJobId` to avoid stale requests

### 3.4 Search Request Optimization

- **Query deduplication**: Candidate IDs deduped via `new Set()` before validation (seen in `searchYouTubeSongs` lines 2421-2436).
- **50-per-chunk batching**: `videos.list` calls process IDs in chunks of 50 (`offset = 0; offset < toFetch.length; offset += 50` — seen in `validateYouTubeVideos` lines 90-99).
- **Deduplication before validation**: `dedupedItems` filter removes duplicate IDs from search results.
- **Cache-first immediate emission**: Before IFrame probing, candidates already having `iframeVerified === true` are emitted immediately without additional probe (lines 2648-2672 in source).
- **Relevance filtering before probing**: Only candidates passing `evaluateSearchRelevance` proceed to IFrame probe (lines 2612-2635).

### 3.5 Quota State Maintenance

- **`lastApiErrorStatus`** records recent API errors in memory; `getYouTubeApiHealthStatus()` also reports per-credential quota/invalid state, counts, and failover state.
- The failover path recognizes only explicit `quotaExceeded` and `dailyLimitExceeded` reasons. Durable quota/invalid markers are stored without API key values under `vikara.ytApiKeyStates.v1`; transient errors and the last message remain in memory.
- Search/validation caches continue to survive application restarts in localStorage and remain reusable within their existing TTL.

### 3.6 Cached Results Reuse After Restart

- **Search cache**: Hydrated on engine startup via `hydrateSearchCache()`. Expired entries (older than 30 min) are dropped. Survives restart if browser/localStorage persists.
- **Validation cache**: Hydrated via `hydrateValidationCache()`. TTL varies: 4 hours for VALID_KARAOKE with `iframeVerified === true`, 24 hours for confirmed restrictions (`NOT_EMBEDDABLE`, `UNAVAILABLE`, `NOT_KARAOKE`, `REJECTED`). Expired entries are dropped; videos needing re-validation will re-trigger API calls.
- **State restoration**: `getYouTubeValidationState(videoId)` returns `"PENDING"` if an in-flight validation exists, `"EXPIRED"` if past TTL, `"UNVERIFIED"` if not in cache, or the canonical 5-state (`VALID_KARAOKE`/`INVALID`/`UNVERIFIED`/`EXPIRED`/`PENDING`).

---

## 4. API Key Management

### 4.1 Key Configuration and Priority

| Source | Configuration/storage | Priority |
|---|---|---|
| Runtime override | `vikara.ytApiKeyOverride.v1` in localStorage; optional project identity via `setRuntimeYouTubeApiKey(key, quotaProjectId?)` | Highest |
| Legacy environment key | `VITE_YOUTUBE_API_KEY`; optional `VITE_YOUTUBE_API_KEY_PROJECT_ID` | Second |
| Environment pool | `VITE_YOUTUBE_API_KEY_POOL` JSON array | After the legacy environment key, in listed order |
| Missing | No configured credentials | Lowest |

The legacy runtime override and `VITE_YOUTUBE_API_KEY` remain compatible. An explicit per-request `apiKey` is managed only if its value matches a configured credential; otherwise it is an isolated request override and cannot participate in cross-project failover.

### 4.2 Environment Pool Configuration

`VITE_YOUTUBE_API_KEY_POOL` is an ordered JSON array. Each entry needs a `key` and the actual Google Cloud `quotaProjectId`; `enabled` defaults to `true`, and `enabled: false` or `disabled: true` excludes an entry. Optional `id`/`label` properties are ignored. Health output uses generated labels (`Additional API Key 1`, etc.) and does not display user-provided labels.

```env
VITE_YOUTUBE_API_KEY_POOL='[{"key":"<key-from-configuration>","quotaProjectId":"<google-cloud-project-id>"},{"key":"<another-key-from-configuration>","quotaProjectId":"<different-google-cloud-project-id>"}]'
```

Project IDs are accepted only when they match the expected Google Cloud project-ID format; invalid or missing identities cannot be used for independent-quota failover. The `VITE_` pool is client-side build configuration, not a secret store; apply the same API restrictions and quota controls as for the existing environment key. Runtime API keys retain their existing localStorage behavior. Neither health reports nor persisted failover-state records include key values.

### 4.3 Explicit-Quota Failover

- A shared request wrapper covers both `search.list` and `videos.list` (including each 50-ID metadata batch). It retries only explicit `quotaExceeded` and `dailyLimitExceeded` API reasons, at most once per credential and at most eight credential attempts per operation.
- Failover is allowed only when the failed credential has an explicit `quotaProjectId` and the next credential has a different project ID. Credentials in the exhausted project are marked exhausted together; credentials with missing/unknown project identity are never treated as independent quota.
- Keys are not rotated round-robin. A successful fallback becomes active for subsequent requests. Cache hits remain usable without an API request.
- Network errors, timeouts, cancellation, `keyInvalid`, and other API errors do not cause quota failover. Same-project keys are never used as a quota workaround.
- If `videos.list` has an explicit quota failure after available credentials have been tried, the search throws `YouTubeServiceError("QUOTA_EXCEEDED")`; it does not silently turn a failed metadata batch into an empty “no matches” result. Validation remains fail-closed.

### 4.4 Key States and Health Reporting

Configured credentials are reported as `ACTIVE`, `STANDBY`, `QUOTA_EXHAUSTED`, `INVALID`, `ERROR`, or `DISABLED`. Health output includes generated non-secret labels (`Runtime override`, `Default API Key`, and ordered `Additional API Key N` labels), active key label, configured/standby/exhausted/invalid/transient-error counts, failover state (`idle`/`active`/`degraded`/`unavailable`), and the last quota reason. The existing readiness card summarizes these fields without showing key values.

`vikara.ytApiKeyStates.v1` stores only generated credential identity labels, `QUOTA_EXHAUSTED`/`INVALID` state, and timestamps. Quota/invalid status survives an app restart; transient network/API errors do not. No API key value is written to this state record or diagnostics.

### 4.5 Invalid and Non-Quota Failures

A `keyInvalid` response marks only that credential `INVALID` and reports `api_error`; it does not trigger quota failover. Other non-quota API errors and network failures are surfaced using the existing error path and do not trigger a retry with another key. Missing credentials continue to produce `MISSING_API_KEY`.

### 4.6 Quota Reset Recovery

Quota state is not cleared just because time has elapsed. If every eligible credential is unavailable, quota-exhausted credentials become eligible after the next midnight in `America/Los_Angeles` (the standard YouTube daily quota reset boundary); configured priority chooses the next credential. A subsequent API request confirms whether quota is available; a renewed quota response marks that project exhausted again. Invalid credentials are not automatically re-enabled.

### 4.7 All Eligible Credentials Exhausted

When no distinct-project fallback remains, searches fail closed with `YouTubeServiceError("QUOTA_EXCEEDED")`; no unverified video is returned. Health reports `quota_exceeded`/`unavailable` and the exhausted counts. Runtime keys without a supplied project identity cannot fail over to the pool, by design. The operator can replace the runtime key or correct the project-aware environment configuration; cached search results remain reusable within their existing TTL.

---

## 5. Search Optimization

### 5.1 Search Request Lifecycle

1. **Cache check** → if fresh cached result, return immediately (0 API calls).
2. **Query normalization** → optionally append "karaoke" if `karaokeOnly=true` and query has no karaoke hint.
3. **Cache key construction** → `${effectiveQuery.toLowerCase()}|${artist.toLowerCase()}|${maxResults}|${pageToken}`.
4. **API call** → `fetchYouTubeDataAPI search.list` with `part=snippet`, `type=video`, `videoEmbeddable=true`, `q=effectiveQuery`, `key=apiKey`.
5. **Deduplication** → remove duplicate video IDs from results.
6. **Batch validation** → `videos.list` on deduped IDs (50-per-chunk).
7. **Classification** → `classifyKaraokeContent()` + `evaluateSearchRelevance()`.
8. **IFrame probing** → `probeYouTubeIframeEmbeddabilityBatch()` for candidates not already `iframeVerified`.
9. **Ranking** → by relevanceScore * 0.65 + karaokeConfidence * 0.35.
10. **Cache persist** → store result in `searchCache` + `persistSearchCache()`.

### 5.2 Search Result Caching

- **TTL**: 30 minutes (`SEARCH_CACHE_TTL_MS`).
- **Max entries**: 60 (`SEARCH_CACHE_MAX_ENTRIES`), LRU-style (newest kept).
- **Storage key**: `vikara.ytSearchCache.v4` in browser `localStorage`.
- **Cache hit behavior**: Returns cached songs with updated validation states from `validationCache`. Increments `cacheHits` metric. Returns `nextPageToken` from cached result.
- **Cache miss behavior**: Triggers full API pipeline, then persists result.

### 5.3 Cache Expiration

- Search cache entries older than 30 minutes are discarded during `hydrateSearchCache()`.
- Validation cache entries have variable TTL:
  - **VALID_KARAOKE** (with `iframeVerified === true`): 4 hours (`VALID_CACHE_TTL_MS = 4 * 60 * 60 * 1000`).
  - **Confirmed restrictions** (`NOT_EMBEDDABLE`, `UNAVAILABLE`, `NOT_KARAOKE`, `REJECTED`): 24 hours (`RESTRICTION_CACHE_TTL_MS = 24 * 60 * 60 * 1000`).
  - Other statuses (`UNVERIFIED`, `PENDING_VALIDATION`): excluded from cache entirely.

### 5.4 Cache Invalidation

- **Automatic**: Entries expire based on TTL during hydration.
- **Manual**: `clearYouTubeCaches()` clears both search and validation caches + `inFlightValidations`, and removes localStorage keys.
- **On key change**: `setRuntimeYouTubeApiKey(key)` clears `searchCache` only (validation cache persists but entries past their TTL are ignored on next hydration).

### 5.5 Duplicate Search Prevention

- `AbortController`-based job coordination: `createBackgroundKaraokeSearchController()` aborts any in-progress search when a new one starts. Prevents overlapping requests for the same or similar queries.
- `inFlightValidations` Map: coalesces concurrent `validateYouTubeVideo` / `validateYouTubeVideos` calls for the same video ID.

### 5.6 Search Result Reuse

- **Within-cache TTL**: If same query within 30 minutes, returns cached result with zero new API calls.
- **Progressive partial results**: `onPartialResult` callback fires as IFrame probes complete, allowing UI to show candidates before full batch finishes.
- **Cross-session**: Cached results from previous session survive restart if browser/localStorage persists (up to TTL limit).

### 5.7 Pagination Behavior

- `nextPageToken` from `search.list` response passed through to caller.
- `loadMoreYouTube` in App.tsx: calls `searchYouTubeSongs` with `pageToken`, checks `jobSnapshot !== searchControllerRef.current!.getLatestJobId()` to avoid stale responses.
- Max 50 results per page; additional pages fetched via `pageToken`.
- No client-side pagination beyond what API returns.

### 5.8 Repeated Searches with Identical Parameters

- First search → API call → cache result (30 min).
- Subsequent identical searches within 30 min → cache hit → 0 API calls, metrics show `cacheHits++`.
- After 30 min → cache expires → new API call.

### 5.9 Search Performance and Response Time

- **Latency tracking**: `searchApiSamples`, `validationLatencyMs`, `timeToFirstValidMs` all tracked in `metricsStore`.
- **Typical flow**: Cache hit ≈ 10-50ms. Full search ≈ 500ms-3s depending on network, API latency, and number of candidates needing IFrame probe.
- **IFrame probe concurrency**: Configurable via `probeConcurrency` option; default batch probes up to 4 at a time.

---

## 6. Quota Exhaustion Handling

### 6.1 Quota Response and Bounded Retry

The transport handles `403` responses whose error reason is exactly `quotaExceeded` or `dailyLimitExceeded`. It records all credentials sharing that `quotaProjectId` as exhausted, then considers an untried credential from a different, explicitly identified project. `rateLimitExceeded` and generic `403` errors are not treated as quota exhaustion for this failover path.

The same bounded transport is used for `search.list` and `videos.list`. Every retry is a safe GET request; a credential is attempted at most once in the operation, with a hard limit of eight attempts. Cancellation stops the operation. Network, timeout, invalid-key, and other API errors do not initiate a quota retry.

### 6.2 Another Eligible Project Exists

The next eligible project is attempted immediately and becomes active on selection/success. A normal successful search continues through the unchanged metadata validation, Karaoke classification, relevance ranking, IFrame verification, and cache pipeline. Search and validation caches are not discarded merely because a quota failure triggered failover.

### 6.3 Metadata Validation Quota Failure

If all eligible projects are exhausted while validating a `videos.list` batch, the outer search raises `YouTubeServiceError("QUOTA_EXCEEDED")`, even if some other batch/video was already validated. It does not silently present the quota failure as “no results.” Public validation results continue to fail closed as `UNVERIFIED`; these results are never cached or made playable.

### 6.4 No Standby or All Eligible Projects Exhausted

When there is no credential from a distinct known quota project, no safe retry is attempted. When every eligible project has exhausted quota, search throws `QUOTA_EXCEEDED`, returns no unverified candidates, and health reports exhausted/unavailable state and counts. Same-project credentials are marked exhausted together.

### 6.5 Persisted Health and Recovery

Quota and invalid-key status are persisted using non-secret credential IDs and timestamps under `vikara.ytApiKeyStates.v1`; raw key values are never stored in this record or health diagnostics. After the next Pacific-time daily quota reset, the oldest exhausted credential may be retried. A successful request restores its project; another quota response marks it exhausted again. Invalid keys require operator correction.

### 6.6 Compatibility and Operator Recovery

The original runtime override and single `VITE_YOUTUBE_API_KEY` remain supported. A single key behaves as before, except quota health is retained and the failure is surfaced consistently. A runtime key may participate in cross-project failover only when its project ID is explicitly set; an unlabelled key is never assumed to belong to a separate quota project. Cached results remain available within their existing TTL.

---

## 7. Error Handling & Recovery

### 7.1 Network Interruptions

- `fetchWithTimeout` wraps `fetch()` with AbortController + timeout.
- On network error or timeout: `err instanceof DOMException && err.name === "AbortError"` → timeout; otherwise `"NETWORK"`.
- `searchYouTubeSongs` throws `YouTubeServiceError("TIMEOUT")` or `YouTubeServiceError("NETWORK")` with user-facing message.
- Compliance test case 12 verifies network timeout throws `YouTubeServiceError("TIMEOUT")` and does not return unverified results.

### 7.2 Request Timeouts

- `VALIDATION_TIMEOUT_MS = 10_000` (10 seconds) for validation operations.
- `fetchWithTimeout` has configurable `timeoutMs` (defaults to `VALIDATION_TIMEOUT_MS`).
- AbortController aborts the request after timeout; `DOMException("AbortError")` is caught and translated to `YouTubeServiceError("TIMEOUT")`.

### 7.3 API Errors

- `classifyApiError(status, payload)` maps:
  - Quota errors (`quotaExceeded`, `dailyLimitExceeded`, `rateLimitExceeded`) → `QUOTA_EXCEEDED`
  - 400/403 status → `API_ERROR` with message "Dịch vụ tìm kiếm và xác minh Karaoke tạm thời gián đoạn. Vui lòng kiểm tra khoá API hoặc thử lại sau."
  - All other statuses → `API_ERROR` with generic message
- `lastApiErrorStatus` is always updated (kind + message + timestamp) on error.
- Health status `getYouTubeApiHealthStatus()` surfaces recent errors only (30-min window).

### 7.4 Invalid API Keys

- `getYouTubeApiKey()` returns `""` when no key configured → `searchYouTubeSongs` throws `YouTubeServiceError("MISSING_API_KEY")` with message "Chưa cấu hình YouTube Data API (VITE_YOUTUBE_API_KEY) nên chưa thể tìm kiếm và xác minh Karaoke."
- Health status: `state === "missing_key"`, detail "Chưa có khoá YouTube Data API để tìm kiếm và xác minh Karaoke."

### 7.5 Revoked or Restricted API Keys

- Behavior same as quota exhaustion — `classifyApiError` maps 403 to `API_ERROR` or `QUOTA_EXCEEDED` depending on error reason.
- Health status reflects the error kind.
- No special handling beyond general error flow.

### 7.6 Quota Exhaustion

- See detailed section 6 above.
- Always fails closed: throws `YouTubeServiceError("QUOTA_EXCEEDED")`, returns zero unverified candidates.

### 7.7 Unexpected API Responses

- The engine assumes YouTube Data API returns structure matching `YtSearchItem` / `YtVideoItem` types.
- If response structure is unexpected (e.g., missing `items`, `items[i].id.videoId`), the code guards with `(searchData.items ?? [])` and `.filter((item) => item.id?.videoId)`.
- If `videos.list` response is malformed, `evaluateYouTubeVideoResource` handles missing fields gracefully, returning `UNVERIFIED` or `UNAVAILABLE` as appropriate.

### 7.8 Empty Search Results

- If `search.list` returns `items: []`, `searchYouTubeSongs` returns `{ songs: [], nextPageToken: undefined, metrics: {...} }` — empty but valid result.
- No error thrown; operator sees "No playable Karaoke versions found."

### 7.9 Partial Request Failures

- `inFlightValidations` Map coalesces concurrent validations of the same video ID.
- If some videos in a batch succeed and others fail, the Map ensures each video gets its own validation result; failures get `UNVERIFIED` / appropriate error status.
- `validateYouTubeVideos` returns `Map<string, YouTubeVideoValidationResult>` — each video ID maps to its own result, even if some failed.

### 7.10 Concurrent Request Failures

- `createBackgroundKaraokeSearchController()` uses `AbortController` — only one search runs at a time. New search aborts previous.
- `inFlightValidations` prevents duplicate `videos.list` requests for same video ID.
- If multiple searches are attempted concurrently, the AbortController pattern ensures only the latest job completes; earlier ones return `{ status: "superseded", jobId }`.

### 7.11 Retry Policies

- **No automatic retry** within the engine. On quota exhaustion, timeout, or network error, the call throws and the caller must decide to retry.
- The `AbortController` pattern means a retry must wait for the previous job to fully expire or be superseded.
- Compliance test case 12 demonstrates that after quota exhaustion, a subsequent search (with same or different query) still fails unless the key/quota situation changes.

### 7.12 Recovery Conditions

- **Quota recovery**: Set new runtime key or wait for daily quota reset. Then retry search.
- **Timeout recovery**: Retry the search; transient network issues often resolve on retry.
- **Key recovery**: Configure a valid key via runtime override or env variable.
- **Cache-assisted recovery**: If cached results exist within TTL, no API call needed — application remains functional without retry.

### 7.13 Unrecoverable Errors

- If no valid API key is configured → `MISSING_API_KEY` error, permanently unrecoverable until key is provided.
- If all quota is exhausted and no alternative key exists → permanently unrecoverable until quota resets or new key is provided.
- These are the only scenarios where the engine cannot recover autonomously.

---

## 8. Performance & Reliability

> **Historical baseline audit:** Sections 8–14 were written before the project-aware API key pool was implemented. Their older findings, diagrams, unresolved questions, and checklists that say “no automatic key rotation” or “single key only” are not current implementation claims. See Sections 4 and 6 for verified current behavior; the other historical findings have not all been re-audited by this change.

### 8.1 API Request Efficiency

- **Deduplication**: Candidate IDs deduped before `videos.list` → reduces quota consumption.
- **50-per-chunk batching**: `videos.list` processes 50 IDs per request → minimizes number of API calls.
- **Cache-first**: 30-minute search cache + 4-hour/24-hour validation cache → many requests avoid API entirely.
- **Progressive emission**: IFrame-verified candidates emitted before full probe batch completes → UI responds faster.

### 8.2 Search Response Time

- **Cache hit**: ~10-50ms (localStorage read).
- **Full search**: 500ms-3s typical; depends on:
  - Network latency to Google APIs
  - Number of candidate videos returned by `search.list`
  - Number of candidates needing IFrame probe (configurable concurrency)
  - IFrame probe API load time (requires loading `https://www.youtube.com/iframe_api`)

### 8.3 Cache Effectiveness

- Measured via `cacheHitRate` in `getYouTubeValidationMetrics()`.
- Typical pattern: First search for a query → cache miss → full pipeline. Repeated same query within 30 min → cache hit → 0 API calls.
- Cache hit rate = `cacheHits / (cacheHits + cacheMisses)`.

### 8.4 Concurrent Request Handling

- **Search**: `AbortController` ensures only one search runs at a time. Previous search cancelled before new one starts.
- **Validation**: `inFlightValidations` Map coalesces concurrent validations of same video ID into a single API call.
- **IFrame probe**: `probeYouTubeIframeEmbeddabilityBatch` supports configurable `concurrency` (default 4).

### 8.5 Resource Consumption

- **Memory**: `searchCache` max 60 entries, `validationCache` max 300 entries, each entry small (timestamp + validation result). `inFlightValidations` and `inFlightProbes` maps cleaned after completion.
- **LocalStorage**: Caches persist in browser localStorage; size depends on number of unique queries/videos validated. TTL-based pruning prevents unbounded growth.
- **No observed memory leaks**: Maps are cleared on cache clear, key change, and component unmount.

### 8.6 Long-Running Application Behavior

- **State**: `metricsStore` accumulates over session but can be reset via `resetYouTubeValidationMetrics()`.
- **Caches**: TTL-based expiration prevents indefinite growth. `persistSearchCache()` and `persistValidationCache()` trim to max entries.
- **AbortController**: Prevents accumulation of stale in-flight searches.
- **localStorage**: No automatic cleanup beyond TTL; operator can call `clearYouTubeCaches()` to reset.

### 8.7 Potential Bottlenecks

- **IFrame probe load**: `loadYouTubeIframeApi()` loads `https://www.youtube.com/iframe_api` — single global promise. If not yet loaded, first probe waits for it (up to 10s timeout). Subsequent probes reuse the same promise.
- **Quota exhaustion**: If quota is exhausted, every API call fails → application stuck until key changes or quota resets.
- **Single key dependency**: Only one key at a time → if that key has limited quota, frequent searches can exhaust it quickly.

### 8.8 Potential Memory or Resource Leaks

- **In-flight probes not cleaned**: `inFlightProbes` Map in `youtubeIframeProbe.ts` is cleared on `setYouTubeIframeProbeOverride(null)` and when each probe promise settles. Should be fine.
- **Search cache not trimmed**: `persistSearchCache()` slices to `SEARCH_CACHE_MAX_ENTRIES` (60) — bounded.
- **Validation cache not trimmed**: `persistValidationCache()` slices to `VALIDATION_CACHE_MAX_ENTRIES` (300) — bounded.
- **AbortController leaks**: `createBackgroundKaraokeSearchController()` creates controller on each search; cancelled controllers should be GC'd. No explicit cleanup beyond abort.

### 8.9 Unnecessary Background Operations

- `persistSearchCache()` and `persistValidationCache()` run after each search/validation batch — I/O to localStorage. Minimal cost.
- `setRuntimeYouTubeApiKey()` clears `searchCache` on every key change — ensures fresh results with new key, but may cause unnecessary re-fetches if old cached results would still be valid.

---

## 9. Business Scenario Inventory

### A. Normal Operations

| Scenario | Trigger | Behavior | Expected | Recovery |
|---|---|---|---|---|
| Initial application startup | App starts, `useEffect` fires | `handleSearchYouTube("nhạc đám cưới")` if `hasYouTubeApiKey()` | Stage shows initial Karaoke suggestions | If no key → health shows `missing_key`, no search |
| First YouTube search | Operator types query, hits search | Full API pipeline: search.list → videos.list → classification → IFrame probe → ranked results | Songs displayed with `youtubeValidationStatus === "VALID_KARAOKE"` + `youtubeIframeVerified === true` | If quota exhausted → error banner |
| Repeated search using identical parameters | Same query within 30 min | Cache hit → returns cached results, 0 API calls | Same results displayed instantly | N/A (cached) |
| Search using different keywords | New query | New cache key → new API pipeline | New results displayed | N/A |
| Search result reuse | Operator selects a song from previous results | Song has `youtubeVideoId`, `youtubeValidationStatus === "VALID_KARAOKE"`, `youtubeIframeVerified === true` → eligible for playback | Video plays in IFrame player | If validation expired → re-search needed |
| Selecting a search result | Operator clicks a song | Song passed to playback pipeline → `YouTubeStagePlayer` → IFrame player loads | Video plays on TV | If `iframeVerified === false` → ineligible, shown as unavailable |
| Pagination | Click "Load more" → `loadMoreYouTube` | Fetches next page via `search.list` with `pageToken` | Additional songs appended | If job superseded → silently ignored |
| Playback after search | Song selected → `YouTubeStagePlayer` loads | IFrame player mounts → `onYouTubeIframeAPIReady` → video plays | Audio/video plays on TV | If `status.embeddable === false` → `NOT_EMBEDDABLE` error |

### B. Quota Optimization

| Scenario | Trigger | Behavior | Expected | Recovery |
|---|---|---|---|---|
| Repeated API requests | Same query fired twice within 30 min | First → API call + cache; second → cache hit, 0 API calls | Second call costs no quota | N/A |
| Duplicate concurrent requests | Two searches started rapidly | `AbortController` aborts previous; only latest completes | No duplicate quota spend | N/A |
| Cache hit | Cached result available within TTL | Returns cached songs, increments `cacheHits` | Zero quota consumption | N/A |
| Cache miss | No cached result | Full pipeline executed, result cached for 30 min | Quota consumed once per 30 min window | Results reusable within TTL |
| Expired cache | Cache older than 30 min | Treated as cache miss → new API call | System remains functional, quota spent as needed | Refresh cache by re-searching |
| Invalidated cache | `clearYouTubeCaches()` called | Both caches cleared, `inFlightValidations` cleared | System resets; next search fresh | N/A |
| Excessive search activity | Operator searches frequently (< 30 min apart) | Each search either cache hit (no quota) or cache miss (one quota spend per 30 min) | Quota consumption controlled by TTL | Educate operator on cache TTL |
| Quota consumption approaching limit | Many searches in short time | `searchApiRequests`/`videosApiRequests` increment; `getYouTubeValidationMetrics()` shows counts | Operator monitors via health status | Set new key or wait for quota reset |

### C. API Key & Quota Failures

| Scenario | Trigger | Behavior | Expected | Recovery |
|---|---|---|---|---|
| Current API key exhausted | `search.list` or `videos.list` returns 403 quota error | `QUOTA_EXCEEDED` thrown; zero unverified candidates; health shows `quota_exceeded` | User sees error, cannot search | Set new runtime key or wait for quota reset |
| Current API key invalid | No key configured or key revoked | `MISSING_API_KEY` thrown; health shows `missing_key` | User cannot search until key provided | Provide valid key via runtime override or env |
| Current API key revoked | YouTube revokes key | Same as invalid key — 403 errors | User cannot search until key provided | Obtain new key |
| Automatic rotation, if supported | N/A — not implemented | No automatic rotation | Operator must manually set new key | Manual intervention required |
| Multiple keys exhausted | Only one key configured; it exhausts | Same as single key exhausted | No search possible | Provide new key |
| All keys exhausted | No valid key anywhere | `missing_key` or `quota_exceeded` depending on state | Full search functionality unavailable | Obtain new key(s) |
| Quota reset | Daily quota resets (typically midnight PT) | Same key becomes usable again | Search resumes without key change | Automatic — no operator action needed |
| Recovery after quota availability returns | New key set or quota resets | `lastApiErrorStatus` cleared; health reverts to `ready`; `searchCache` cleared to force fresh results | Normal search functionality restored | Done by operator or automatic |

### D. Network & API Failures

| Scenario | Trigger | Behavior | Expected | Recovery |
|---|---|---|---|---|
| No Internet connection | Network offline | `fetch` throws → `NETWORK` or `TIMEOUT` error | User sees error message, no results | Restore internet, retry search |
| Unstable network | Intermittent connectivity | May succeed on retry; may throw `TIMEOUT` | System resilient to transient failures | Retry search |
| Slow API response | Google APIs slow to respond | `fetchWithTimeout` timeout after 10s → `TIMEOUT` error | User sees timeout message, can retry | Retry search |
| Request timeout | `fetchWithTimeout` timeout exceeded | `YouTubeServiceError("TIMEOUT")` thrown | User sees "Hết thời gian chờ..." message | Retry search |
| HTTP errors (400, 403, etc.) | API returns error status | `classifyApiError` maps to `QUOTA_EXCEEDED` or `API_ERROR` | Appropriate error displayed | Depends on error type |
| API service unavailable | YouTube API downtime | Same as HTTP errors; `API_ERROR` | User cannot reach YouTube | Wait for YouTube to recover |
| Unexpected response structure | API returns different JSON shape | Guarded with `?? []` and `.filter((i) => i.id?.videoId)` | System degrades gracefully, may return fewer results | Operator may need to re-search |
| Partial API response | Some fields missing | `evaluateYouTubeVideoResource` handles missing fields gracefully | Video validated with available data; missing fields use defaults | N/A |

### E. Application Lifecycle

| Scenario | Trigger | Behavior | Expected | Recovery |
|---|---|---|---|---|
| Application startup | App launches | `handleSearchYouTube("nhạc đám cưới")` if key present | Initial suggestions on TV | If no key → health banner |
| Application restart | App restarted after closure | Cached results from localStorage survive (within TTL); `lastApiErrorStatus` lost | Cached searches work without new API calls; health resets to `ready` if no recent error | If no cached results → first search may fail if key/quota issue |
| Unexpected application termination | Crash or force-close | In-memory state lost; localStorage caches persist | Cached results reusable on restart | N/A |
| State restoration | After restart | `hydrateSearchCache()` + `hydrateValidationCache()` restore cached states | Previous search results available if within TTL | If caches expired → new API calls needed |
| Long-running sessions | Session lasts hours | Caches may expire (30 min search, 4h/24h validation) | Subsequent searches trigger new API calls (or cache hits if still valid) | Re-search or wait for cache |
| Multiple simultaneous requests | Operator triggers several searches quickly | `AbortController` serializes; only latest completes; earlier return `superseded` | No duplicate quota spend; UI shows newest results | N/A (by design) |
| Search while another request still running | New search starts during prior search | Prior search aborted; new search starts from scratch | Latest search result displayed; prior result discarded | N/A |

---

## 10. Business Logic Completeness Audit

### 10.1 Missing Scenario Detection

| Gap | Description | Conditions | Impact |
|---|---|---|---|
| **No automatic key rotation** | When current key exhausts quota, engine does not switch to a secondary key | Single key configured; quota exhausted | Search fails entirely until operator provides new key — critical for multi-day wedding events | Critical |
| **No quota reset awareness** | Engine does not track or signal when daily quota resets | Operates across day boundaries (e.g., wedding day 1 → day 2) | Operator unaware quota reset occurred; may think key is broken | High |
| **In-memory error state loss on restart** | `lastApiErrorStatus` is not persisted to localStorage | App restarted after quota exhaustion | Health status forgets prior error; may show `ready` instead of `quota_exceeded`, misleading operator | High |
| **Cache invalidation on key change** | `setRuntimeYouTubeApiKey()` clears `searchCache` but not `validationCache` | Operator changes runtime key mid-event | Validation cache may contain results from old key; eligibility checks use old validation states → potentially stale/ineligible results | High |
| **No quasi-ratelimit protection** | No delay/throttle between searches even when cache misses | Frequent searches with cache misses → rapid quota consumption | Quota exhausted faster than necessary; no backoff between attempts | Medium |
| **IFrame probe concurrency risk** | Default concurrency = 4; no upper bound per session | Many simultaneous searches with many new candidates | IFrame API load time may balloon; `loadYouTubeIframeApi()` timeout 10s may fire for first probe | Medium |
| **Search cache key sensitivity to query wording** | `effectiveQuery` differs only by "karaoke" append; minor wording changes miss cache | Operator searches "Bài hát cưới" then "cưới bài hát" | Both trigger new API calls instead of cache hit; minor optimization opportunity | Low |
| **No per-query quota budget** | No tracking of quota used per search query type | Different query types return different numbers of candidates | Operator cannot budget quota per event phase (e.g., ceremony vs. reception) | Low |
| **No graceful degradation on IFrame probe failure** | If IFrame probe fails for all candidates, results still returned but with `iframeVerified: false` | All probed videos fail IFrame probe | Zero eligible songs for playback; operator must re-search with different videos | Medium |

### 10.2 Business Logic Gap Analysis

| Gap | Why it is a problem | Conditions | Expected behavior | Impact | Classification |
|---|---|---|---|---|---|
| **No automatic key rotation** | Search fails completely when key exhausts; operator must intervene | Single key, quota exhausted during event | System should either rotate to secondary key or surface clear guidance for key replacement | High — renders Engine unusable during critical event if key exhausts | Both business & implementation |
| **No quota reset signaling** | Operator may repeatedly try exhausted key thinking it's broken | Wedding event spanning multiple days | System should detect/display when quota resets (or elapsed time since exhaustion) | Medium — operational confusion, unnecessary retry attempts | Business logic |
| **In-memory error state lost on restart** | Health status may mislead operator after restart | App restarted after quota exhaustion | `lastApiErrorStatus` should be persisted or re-fetched from stored state | Medium — operator may wrongly think key is valid when it's not | Both |
| **Stale validation cache after key change** | Validation results from old key used with new key | Key changed mid-event | `setRuntimeYouTubeApiKey()` should also clear validationCache, or validation states should be re-evaluated against new key | High — may display songs as eligible/ineligible incorrectly based on old key's validations | Both |
| **No quasi-ratelimit protection** | Rapid successive searches exhaust quota unnecessarily | Operator mashes search button during demo or stress | Add minimal delay (e.g., 200ms) between cache-miss searches, or rely on TTL | Low — minor optimization, not critical | Implementation |
| **IFrame probe concurrency risk** | Too many concurrent probes may overwhelm browser or YouTube API | Multiple searches with many new candidates | Reduce default concurrency or add backoff between probe batches | Low — edge case during heavy load | Implementation |
| **Search cache key sensitivity** | Slight query variations waste cache | Searching similar but not identical keywords | Consider fuzzy matching or prefix-based caching for common wedding song patterns | Low — usability improvement | Implementation |
| **No per-query quota budget** | Operator cannot plan quota usage across event phases | Long event with multiple search phases | Add quota-tracking per query type or suggest conservative maxResults | Low — nice-to-have | Business logic |
| **No graceful degradation on IFrame probe failure** | Zero playable songs when all IFrame probes fail | All candidates have embeddability restrictions | System should fallback to candidates with only metadata validation (iframeVerified: false) but still `VALID_KARAOKE` status, with operator warning | Medium — reduced playback options during event | Both |

### 10.3 Reliability & Consistency Audit

Can the Engine:

- **Minimize unnecessary API quota consumption?** ✅ Yes — cache hit avoids API; deduplication + 50-chunk batching reduces per-search quota; TTL-based caching limits re-consumption.
- **Prevent duplicate requests?** ✅ Yes — `AbortController` serializes searches; `inFlightValidations` coalesces concurrent validations.
- **Maintain consistent state during concurrent operations?** ✅ Yes — AbortController + jobId tracking ensures only latest search's results are valid; earlier results superseded.
- **Avoid infinite retry loops?** ✅ Yes — no automatic retry; errors throw and caller must explicitly retry. However, caller may retry infinitely if not guarded.
- **Prevent repeated use of exhausted API keys?** ⚠️ Partially — `lastApiErrorStatus` tracks recent quota error (30 min), but no prevention of using same exhausted key; operator must manually rotate.
- **Recover safely after temporary failures?** ✅ Yes — network timeout throws error; caller can retry. Quota exhaustion throws error; caller must set new key or wait for reset.
- **Handle all available API keys being exhausted?** ✅ Yes — throws `QUOTA_EXCEEDED`; no unverified results returned. Recovery requires new key.
- **Maintain usable functionality when API resources unavailable?** ⚠️ Partially — if no cached results, search is completely unavailable. If cached results exist within TTL, those remain usable.
- **Avoid inconsistent cache and quota states?** ⚠️ Partially — `lastApiErrorStatus` is in-memory only; after restart it's lost, potentially leading to inconsistency between actual quota state and health status.
- **Restore state correctly after application restart?** ✅ Partially — caches persist in localStorage, but `lastApiErrorStatus` does not. Health status resets to `ready`; operator may be misled.

### 10.4 Technical Implementation Audit

| Issue | Description | Severity |
|---|---|---|
| **`lastApiErrorStatus` not persisted across restarts** | Health state lost after app restart; operator may misread status | High — operational risk |
| **`setRuntimeYouTubeApiKey()` clears only `searchCache`, not `validationCache`** | Validation results from old key used with new key; stale eligibility states | High — critical after key change mid-event |
| **No automatic key rotation** | Single point of failure if key exhausts | High — critical for multi-day events |
| **In-memory `lastApiErrorStatus`** | Lost on restart; no persistence mechanism | Medium — health status inconsistency |
| **IFrame probe concurrency unbounded per session** | Default 4 may be too high for some network conditions; no per-session limit | Low-Medium |
| **No quasi-ratelimit protection between cache-miss searches** | Rapid successive searches can exhaust quota unnecessarily | Low |
| **`evaluateSearchRelevance` stop words may filter meaningful tokens for Vietnamese queries** | Query stop words list includes many Vietnamese words (nhac, bai, hat, etc.) | Medium — may reduce relevance for Vietnamese wedding songs |
| **Validation cache TTL asymmetry** | 4 hours for VALID_KARAOKE with iframeVerified, 24h for restrictions; unclear rationale may cause confusion | Low |
| **`clearYouTubeCaches()` only client-side** | No server-side invalidation; if deployment changes keys, stale caches persist | Low |
| **Stop words list too aggressive for Vietnamese** | Many common Vietnamese words removed; may degrade token extraction for song/artist names | Medium — relevance impact for Vietnamese queries |

---

## 11. Prioritization of Findings

| Priority | Finding | Description |
|---|---|---|
| **P0 Critical** | No automatic key rotation | Single key exhaustion stops all searches — core functionality fails |
| **P0 Critical** | `lastApiErrorStatus` not persisted across restarts | Operator may misread health status after restart; may wrongly think key is valid |
| **P0 Critical** | `setRuntimeYouTubeApiKey()` clears only `searchCache`, not `validationCache` | Stale validation states after key change; songs may be incorrectly eligible/ineligible |
| **P1 High** | No quota reset signaling/awareness | Operator unaware when quota resets; may retry exhausted key unnecessarily |
| **P1 High** | Stale validation cache after key change | Validation results from old key used with new key — incorrect eligibility |
| **P1 High** | No graceful degradation when all IFrame probes fail | Zero playable songs; operator must re-search with different videos |
| **P2 Medium** | No quasi-ratelimit protection between searches | Rapid successive searches can exhaust quota unnecessarily |
| **P2 Medium** | Aggressive stop words list for Vietnamese queries | May reduce relevance of search results for Vietnamese wedding songs |
| **P3 Low** | IFrame probe concurrency not bounded per session | May cause resource issues during heavy concurrent load |
| **P3 Low** | Search cache key sensitivity to minor query variations | Wasted cache hits for semantically similar queries |

---

## 12. Acceptance Criteria

### 12.1 Quota Optimization

- [ ] Cache hit for identical search query within 30 minutes returns results with zero API calls (`cacheHits` incremented, `apiRequests` unchanged).
- [ ] Candidate video IDs are deduplicated before `videos.list` batch call.
- [ ] `videos.list` calls process IDs in chunks of 50, minimizing number of API requests.
- [ ] `search.cache` TTL is 30 minutes; `validation` TTL is 4 hours (VALID_KARAOKE with iframeVerified) or 24 hours (restrictions).
- [ ] `cacheHitRate` accurately reflects `cacheHits / (cacheHits + cacheMisses)`.

### 12.2 API Key Rotation

- [ ] `getConfiguredYouTubeApiKeySource()` reports `"runtime"`, `"env"`, or `"none"` correctly.
- [ ] `setRuntimeYouTubeApiKey(key)` stores key in `localStorage` and clears `searchCache`.
- [ ] Health status `getYouTubeApiHealthStatus()` surfaces `quota_exceeded` within 30 minutes of error.
- [ ] `hasYouTubeApiKey()` returns `false` when no key configured.

### 12.3 Cache Behavior

- [ ] Search cache entry older than 30 minutes is discarded on hydration; new API call triggered.
- [ ] Validation cache entry older than TTL (4h/24h) is discarded; re-validation triggered.
- [ ] `clearYouTubeCaches()` clears search cache, validation cache, and in-flight validations; removes localStorage keys.
- [ ] After `setRuntimeYouTubeApiKey()`, operator can perform new searches with fresh results.

### 12.4 Duplicate Request Prevention

- [ ] `createBackgroundKaraokeSearchController()` aborts previous search when new one starts.
- [ ] Only the latest job's result is considered valid; earlier jobs return `{ status: "superseded", jobId }`.
- [ ] `inFlightValidations` Map coalesces concurrent validations of same video ID into single API call.

### 12.5 Concurrent Operations

- [ ] Multiple simultaneous search requests are serialized via AbortController; only latest completes successfully.
- [ ] Earlier completed searches return `{ status: "error" | "superseded" }` and do not overwrite newer results.
- [ ] `loadMoreYouTube` checks `jobSnapshot !== searchControllerRef.current!.getLatestJobId()` before updating state.

### 12.6 Quota Exhaustion

- [ ] When quota exceeded, `searchYouTubeSongs` throws `YouTubeServiceError` with `kind === "QUOTA_EXCEEDED"`.
- [ ] Zero unverified candidates returned on quota exhaustion — fail-closed behavior.
- [ ] `getYouTubeApiHealthStatus().state === "quota_exceeded"` when recent quota error exists (30-min window).
- [ ] Operator can recover by setting new runtime key via `setRuntimeYouTubeApiKey()` or waiting for quota reset.

### 12.7 Network Failure

- [ ] Network timeout throws `YouTubeServiceError` with `kind === "TIMEOUT"`.
- [ ] Network error throws `YouTubeServiceError` with `kind === "NETWORK"`.
- [ ] User-facing messages are localized Vietnamese: "Hết thời gian chờ kết nối dịch vụ tìm kiếm Karaoke", "Dịch vụ tìm kiếm Karaoke tạm thời gián đoạn", etc.

### 12.8 Recovery Behavior

- [ ] After new runtime key set, `lastApiErrorStatus` cleared, health reverts to `ready`.
- [ ] After quota reset (no key change), if cached results exist within TTL, searches succeed without new API calls.
- [ ] `resetYouTubeValidationMetrics()` resets all accumulated metrics.

### 12.9 Application Restart

- [ ] Cached results from localStorage survive restart if within TTL.
- [ ] Health status after restart reflects current key/quota state (may reset to `ready` if no recent error in memory).
- [ ] `hydrateSearchCache()` and `hydrateValidationCache()` correctly restore cached states.

### 12.10 Long-Running Reliability

- [ ] Caches do not grow unbounded (max 60 search entries, 300 validation entries).
- [ ] `persistSearchCache()` and `persistValidationCache()` trim to max entries before writing to localStorage.
- [ ] No observed memory leaks from in-flight maps over typical usage hours.

---

## 13. Architecture & Documentation Diagrams

### 13.1 Overall YouTube Optimization Engine Architecture

```mermaid
flowchart TD
    subgraph User Layer
        UI[Operator UI: Search, Load More, Song Selection]
        Settings[DesktopSettingsPage: API Key Override]
        Readiness[PreEventReadinessCard: API Health Status]
    end

    subgraph Browser Layer
        dir[AbortController Coordinator]
        ctrl[BackgroundKaraokeSearchController]
        search[searchYouTubeSongs]
        validate[validateYouTubeVideos / validateYouTubeVideo]
        cacheSearch[searchCache Map: 30-min TTL]
        cacheVal[validationCache Map: 4h/24h TTL]
        inFlight[inFlightValidations Map]
        metrics[metricsStore: request counts, latency samples]
        health[getYouTubeApiHealthStatus]
        keyMgmt[getYouTubeApiKey / setRuntimeYouTubeApiKey]
    end

    subgraph YouTube Data APIs
        searchAPI[YouTube Data API v3: search.list]
        videosAPI[YouTube Data API v3: videos.list]
    end

    subgraph IFrame Player API
        probe[probeYouTubeIframeEmbeddabilityBatch]
        iframeLoad[loadYouTubeIframeApi: single shared promise]
    end

    subgraph Classification
        classify[classifyKaraokeContent: multi-signal verdict]
        relevance[evaluateSearchRelevance: song/artist match]
    end

    UI -->|search query| ctrl
    ctrl -->|abort previous| dir
    dir -->|start new job| search
    search -->|hydrate cache| cacheSearch
    cacheHit{Cache Hit?}
    cacheHit -->|yes|| cacheSearch --return cached| UI
    cacheHit -->|no| search -->|build query| searchAPI
    searchAPI -->|return items| search
    search -->|dedup IDs| validate
    validate -->|batch videos.list| videosAPI
    videosAPI -->|validation results| validate
    validate -->|classify + relevance| classify
    classify -->|VALID_KARAOKE candidates| relevance
    relevance -->|ranked candidates| probe
    probe -->|IFrame verify| iframeLoad
    probe -->|results merged| cacheVal
    cacheVal -->|persist| localStorage
    keyMgmt -->|key override| search
    keyMgmt -->|health check| health
    health -->|state display| Readiness
    Settings -->|set runtime key| keyMgmt
```

### 13.2 YouTube Search Request Lifecycle

```mermaid
flowchart TD
    A[Start searchYouTubeSongs] --> B{hydrateSearchCache}
    B -->|Cache Hit| C[Return cached result + update metrics]
    B -->|Cache Miss| D[Normalize query, build cacheKey]
    D --> E[Fetch YouTube Data API search.list]
    E --> F{Deduplicate video IDs}
    F -->|Deduped IDs| G[Batch validate via videos.list]
    G -->|Validation Results| H{Filter VALID_KARAOKE + relevance}
    H -->|Pass| I[Parallel IFrame probe (batch)]
    I -->|Probe Results| J[Merge probe + rank by score]
    J -->|Eligible Songs| K[Persist search cache + return]
    K -->|End|
    H -->|Fail/Empty| L[Return empty songs array + nextPageToken undefined]
    L -->|End|
```

### 13.3 API Quota Consumption and Optimization Flow

```mermaid
flowchart TD
    A[Start Search] --> B{Search Cache Hit?}
    B -->|Yes| C[Return Cached Result<br/>0 API Calls<br/>cacheHits++]
    B -->|No| D[fetch search.list<br/>+1 searchApiRequests]
    D --> E[Deduplicate IDs]
    E --> F[Batch videos.list (50/chunk)<br/>+1 videosApiRequests per chunk]
    F --> G[Classify + Relevance Filter]
    G -->|Candidates| H[IFrame Probe Batch<br/>+1 iframeProbeRequests per ID]
    H -->|Probe Results| I[Rank & Return Eligible Songs]
    I --> J[Persist Search Cache (30-min TTL)]
    J --> K[Update Metrics]
    K --> L[End]
    style A fill:#e3f2fd
    style C fill:#c8e6c9
    style D fill:#bbdefb
    style F fill:#90caf9
    style H fill:#ffeb3b
```

### 13.4 API Key Rotation and Quota Exhaustion Flow

```mermaid
flowchart TD
    A[Search Request] --> B{hasYouTubeApiKey?}
    B -->|No| C[Throw MISSING_API_KEY<br/>Health: missing_key]
    B -->|Yes| D[fetch API call]
    D -->|Success| E[Return Results<br/>Cache Result<br/>Update Metrics]
    D -->|403 Quota Exceeded| F[classifyApiError<br/>lastApiErrorStatus = QUOTA_EXCEEDED]
    F --> G[Throw YouTubeServiceError(QUOTA_EXCEEDED)<br/>Health: quota_exceeded (30 min window)]
    G --> H[Operator Actions:]
    H -->|Set new runtime key| I[setRuntimeYouTubeApiKey()<br/>lastApiErrorStatus cleared<br/>searchCache cleared]
    H -->|Wait for quota reset| J[Quota resets daily<br/>Same key usable again]
    H -->|Provide new key| K[Update VITE_YOUTUBE_API_KEY env<br/>or set new runtime key]
    style D fill:#e3f2fd
    style F fill:#ffcdd2
    style G fill:#ffcdd2
    style H fill:#fff9c4
```

### 13.5 Cache Hit and Cache Miss Flow

```mermaid
flowchart TD
    A[Engine Start] --> B[hydrateSearchCache from localStorage]
    B --> C{Cache Key Found?}
    C -->|Yes, not expired| D[Use cached result<br/>cacheHits++<br/>0 API calls]
    C -->|No/Expired| E[Proceed to API pipeline]
    E --> F[fetch search.list + videos.list]
    F --> G[Deduplicate + Validate]
    G --> H[IFrame Probe (if needed)]
    H --> I[Rank & Return Eligible Songs]
    I --> J[persistSearchCache<br/>(write to localStorage, trim to 60)]
    J --> K[End]
    style D fill:#c8e6c9
    style E fill:#bbdefb
    style K fill:#c8e6c9
```

### 13.6 Error Handling and Recovery Flow

```mermaid
flowchart TD
    A[API Response] --> B{Is Error?}
    B -->|Yes| C{Quota Error?}
    C -->|Yes| D[classifyApiError<br/>lastApiErrorStatus = QUOTA_EXCEEDED]
    C -->|No| E[classifyApiError<br/>lastApiErrorStatus = API_ERROR]
    D --> F[Throw YouTubeServiceError(QUOTA_EXCEEDED)
    E --> G[Throw YouTubeServiceError(API_ERROR)
    F --> H[Health: quota_exceeded (30 min)]
    G --> Health: api_error (30 min)
    H --> I[Operator: set new key or wait]
    I --> J[setRuntimeYouTubeApiKey()<br/>lastApiErrorStatus cleared<br/>health: ready]
    J --> K[Normal search resumes]
    style C fill:#bbdefb
    style D fill:#ff8a80
    style E fill:#ff8a80
    style J fill:#c8e6c9
```

---

## 14. Final Assessment

### 14.1 Is the existing YouTube Optimization Engine business logic sufficiently complete?

**No** — the engine is functional for normal operations with a single API key, but has several critical gaps that affect reliability during real wedding-day operations, especially across multiple days or when quota is exhausted.

### 14.2 Which capabilities are already implemented and verified?

- ✅ Core search pipeline: `search.list` → `videos.list` → Karaoke classification → IFrame probe → ranked results
- ✅ Search result caching (30-min TTL) with persistence to localStorage
- ✅ Validation caching (4-hour TTL for VALID_KARAOKE with iframeVerified, 24-hour for restrictions) with persistence to localStorage
- ✅ Candidate video ID deduplication before batch validation
- ✅ 50-per-chunk `videos.list` batching to minimize quota
- ✅ `AbortController`-based search job coordination (supersedes older searches)
- ✅ `inFlightValidations` Map coalesces concurrent validations
- ✅ Quota error detection (`isQuotaError`, `classifyApiError`) and `lastApiErrorStatus` tracking
- ✅ Fail-closed behavior: quota exhaustion and network timeout throw `YouTubeServiceError`, never return unverified results
- ✅ API key management: runtime override (localStorage) + env variable fallback
- ✅ Health status reporting: `getYouTubeApiHealthStatus()` with states ready/missing_key/quota_exceeded/api_error
- ✅ IFrame embeddability verification via official YouTube IFrame Player API
- ✅ Strict Karaoke content classification with multi-signal validation
- ✅ Search relevance evaluation against requested song/artist
- ✅ Progressive partial result emission via `onPartialResult`
- ✅ Comprehensive compliance tests verifying quota exhaustion, timeout, and search behavior

### 14.3 Which important scenarios are missing?

- ❌ **No automatic key rotation** when current key exhausts quota — operator must manually intervene
- ❌ **In-memory `lastApiErrorStatus` lost on application restart** — health state inconsistency after restart
- ❌ **Validation cache not cleared on key change** — stale eligibility states may persist after operator sets new runtime key
- ❌ **No quota reset signaling** — operator unaware when quota resets
- ❌ **No graceful degradation when all IFrame probes fail** — zero playable songs; operator must re-search
- ❌ **No quasi-ratelimit protection** between searches — rapid successive cache-miss searches can exhaust quota
- ❌ **Aggressive stop words list for Vietnamese queries** — may reduce relevance for Vietnamese wedding song keywords

### 14.4 Which business logic gaps could affect a real wedding-day operation?

| Gap | Real-world impact |
|---|---|
| No automatic key rotation | If the single YouTube API key exhausts quota during the wedding event (e.g., many searches, long event), all karaoke search stops working until operator intervenes — critical for multi-day events |
| Validation cache not cleared on key change | Operator changes runtime key mid-event; old validation states may still mark songs as eligible/ineligible based on prior key's results — may display wrong songs as playable or hide eligible ones |
| `lastApiErrorStatus` lost on restart | After app restart (e.g., crash, update), health status may misleadingly show `ready` instead of `quota_exceeded` — operator may wrongly think key is valid when it's not |
| No quota reset awareness | Operator may repeatedly try an exhausted key for multiple days, thinking it's broken, when quota simply resets daily — unnecessary frustration |
| No graceful IFrame probe fallback | If all probed videos have embeddability restrictions, zero songs are eligible for playback — operator must manually re-search with different videos |

### 14.5 Which technical issues should be addressed?

- **P0**: Persist `lastApiErrorStatus` across restarts or re-fetch from stored state
- **P0**: Clear validation cache when `setRuntimeYouTubeApiKey()` is called
- **P1**: Add awareness/notification of quota reset timing or elapsed time since exhaustion
- **P1**: Add graceful degradation fallback when IFrame probe yields zero playable candidates
- **P2**: Add minimal delay between cache-miss searches
- **P2**: Review/expand Vietnamese stop words list for `extractMeaningfulTokens` to improve relevance
- **P3**: Consider bounding IFrame probe concurrency per session

### 14.6 Which improvements are necessary before considering the Engine production-ready?

**Necessary (P0/P1):**
1. Persist API error state across restarts so operator has accurate health status after restart
2. Clear validation cache on runtime key change to prevent stale eligibility states
3. Add guidance/notification for quota reset/recovery

**Recommended (P2/P3):**
4. Add quasi-ratelimit between cache-miss searches
5. Review/expand Vietnamese stop words for token extraction relevance
6. Add graceful fallback when IFrame probe yields no playable results
7. Consider per-session IFrame probe concurrency limit

**Optional (P3):**
8. Add automatic key rotation support (secondary key pool)
9. Add quota budget tracking per event phase
10. Add fuzzy/query prefix caching for common wedding song patterns

### 14.7 Unresolved questions requiring human confirmation

1. Should the engine support multiple API keys with automatic rotation, or remain single-key with runtime override only?
2. Should `lastApiErrorStatus` be persisted to localStorage (survives restart) or kept in-memory only?
3. What is the desired behavior when all IFrame probes fail — should the engine fallback to metadata-validated-only candidates with a warning, or require full IFrame verification?
4. Should the Vietnamese stop words list be reviewed/expanded for better song/artist token extraction?
5. What is the acceptable TTL for search cache given wedding event patterns (typically hours, not minutes)?