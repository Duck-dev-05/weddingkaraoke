import type {
  Genre,
  Song,
  YouTubeEligibilityFailureClass,
  YouTubePlaybackErrorCategory,
  YouTubeValidationErrorKind,
  YouTubeValidationState,
  YouTubeValidationStatus,
} from "../types";
import {
  probeYouTubeIframeEmbeddabilityBatch,
  type YouTubeIframeProbeFn,
  type YouTubeIframeProbeResult,
} from "./youtubeIframeProbe";

const YT_API_BASE = "https://www.googleapis.com/youtube/v3";
const DEFAULT_REGION_CODE = "VN";
const VALIDATION_TIMEOUT_MS = 10_000;

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const SEARCH_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SEARCH_CACHE_STORAGE_KEY = "vikara.ytSearchCache.v4";
const SEARCH_CACHE_MAX_ENTRIES = 60;

const VALID_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours for VALID_KARAOKE
const RESTRICTION_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for confirmed restrictions
const VALIDATION_CACHE_STORAGE_KEY = "vikara.ytValidationCache.v3";
const VALIDATION_CACHE_MAX_ENTRIES = 300;
const RUNTIME_API_KEY_STORAGE_KEY = "vikara.ytApiKeyOverride.v1";
const API_KEY_STATE_STORAGE_KEY = "vikara.ytApiKeyStates.v1";
const MAX_FAILOVER_ATTEMPTS = 8;

export type YouTubeApiKeyState =
  | "ACTIVE"
  | "STANDBY"
  | "QUOTA_EXHAUSTED"
  | "INVALID"
  | "ERROR"
  | "DISABLED";

type YouTubeApiKeySource = "runtime" | "env";

interface ManagedYouTubeApiKey {
  id: string;
  label: string;
  key: string;
  source: YouTubeApiKeySource;
  quotaProjectId: string | null;
  disabled: boolean;
  state: YouTubeApiKeyState;
  stateChangedAt: number;
}

interface PersistedYouTubeApiKeyState {
  state: "QUOTA_EXHAUSTED" | "INVALID";
  stateChangedAt: number;
}

export const EMPTY_KARAOKE_SEARCH_MESSAGE =
  "No playable Karaoke versions found. Please try another search.";

export interface YouTubeLatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
}

export interface YouTubeValidationMetricsSnapshot {
  searchApiLatencyMs: YouTubeLatencyStats;
  metadataValidationLatencyMs: YouTubeLatencyStats;
  iframeProbeLatencyMs: YouTubeLatencyStats;
  searchToFirstValidLatencyMs: YouTubeLatencyStats;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  apiRequestCount: {
    searchApiRequests: number;
    videosApiRequests: number;
    iframeProbeRequests: number;
    total: number;
  };
  validatedTotal: number;
  validCount: number;
  failedCount: number;
  failureRate: number;
  validationThroughputPerSec: number;
}

export interface YouTubeSearchMetrics {
  searchLatencyMs: number;
  validationLatencyMs: number;
  timeToFirstValidMs: number | null;
  cacheHits: number;
  cacheMisses: number;
  apiRequests: number;
}

export interface YouTubeSearchOptions {
  query: string;
  expectedArtist?: string;
  karaokeOnly?: boolean;
  maxResults?: number;
  pageToken?: string;
  signal?: AbortSignal;
  apiKey?: string;
  iframeProbe?: YouTubeIframeProbeFn;
  probeTimeoutMs?: number;
  probeConcurrency?: number;
  /**
   * Invoked progressively as soon as validated `VALID_KARAOKE` candidates
   * complete all checks (cache-first or parallel IFrame probe). Never receives
   * `PENDING`, `INVALID`, `UNVERIFIED`, or `EXPIRED` candidates.
   */
  onPartialResult?: (partial: YouTubeSearchResult) => void;
}

export interface YouTubeSearchResult {
  songs: Song[];
  nextPageToken?: string;
  metrics?: YouTubeSearchMetrics;
}

export type KaraokeContentVerdict = "KARAOKE" | "NOT_KARAOKE" | "UNVERIFIED";

export interface KaraokeClassificationResult {
  verdict: KaraokeContentVerdict;
  confidence: number;
  reason: string | null;
  positiveSignals: string[];
  negativeSignals: string[];
}

export interface SearchRelevanceResult {
  relevant: boolean;
  score: number;
  reason: string | null;
}

export interface YouTubeVideoValidationResult {
  videoId: string;
  status: YouTubeValidationStatus;
  validationState?: YouTubeValidationState;
  failureClass?: YouTubeEligibilityFailureClass | null;
  iframeVerified?: boolean;
  reason: string | null;
  validatedAt: string;
  rightsReviewRequired: boolean;
  needsRevalidation?: boolean;
  confirmedRestriction?: boolean;
  errorKind?: YouTubeValidationErrorKind | null;
  karaokeConfidence?: number;
  durationSeconds?: number;
  title?: string;
  description?: string;
  channelTitle?: string;
  tags?: string[];
  thumbnailUrl?: string;
}

export interface YtSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    description?: string;
    channelTitle?: string;
    liveBroadcastContent?: string;
    thumbnails?: {
      medium?: { url?: string };
      high?: { url?: string };
      default?: { url?: string };
    };
  };
}

export interface YtVideoItem {
  id?: string;
  snippet?: {
    title?: string;
    description?: string;
    channelTitle?: string;
    tags?: string[];
    categoryId?: string;
    liveBroadcastContent?: string;
    thumbnails?: {
      medium?: { url?: string };
      high?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    duration?: string;
    regionRestriction?: {
      allowed?: string[];
      blocked?: string[];
    };
    contentRating?: {
      ytRating?: string;
    };
  };
  status?: {
    uploadStatus?: string;
    privacyStatus?: string;
    embeddable?: boolean;
    rejectionReason?: string;
    failureReason?: string;
  };
}

interface YtApiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
  };
}

export class YouTubeServiceError extends Error {
  readonly kind: YouTubeValidationErrorKind;

  constructor(kind: YouTubeValidationErrorKind, message: string) {
    super(message);
    this.name = "YouTubeServiceError";
    this.kind = kind;
  }
}

interface CachedSearchEntry {
  timestamp: number;
  result: YouTubeSearchResult;
}

interface CachedValidationEntry {
  timestamp: number;
  result: YouTubeVideoValidationResult;
}

const searchCache = new Map<string, CachedSearchEntry>();
const validationCache = new Map<string, CachedValidationEntry>();
const inFlightValidations = new Map<string, Promise<YouTubeVideoValidationResult>>();

let searchCacheHydrated = false;
let validationCacheHydrated = false;

const MAX_LATENCY_SAMPLES = 200;

interface MetricsAccumulator {
  searchApiSamples: number[];
  metadataValidationSamples: number[];
  iframeProbeSamples: number[];
  searchToFirstValidSamples: number[];
  cacheHits: number;
  cacheMisses: number;
  searchApiRequests: number;
  videosApiRequests: number;
  iframeProbeRequests: number;
  validatedTotal: number;
  validCount: number;
  failedCount: number;
  totalValidationWallMs: number;
}

function createEmptyMetrics(): MetricsAccumulator {
  return {
    searchApiSamples: [],
    metadataValidationSamples: [],
    iframeProbeSamples: [],
    searchToFirstValidSamples: [],
    cacheHits: 0,
    cacheMisses: 0,
    searchApiRequests: 0,
    videosApiRequests: 0,
    iframeProbeRequests: 0,
    validatedTotal: 0,
    validCount: 0,
    failedCount: 0,
    totalValidationWallMs: 0,
  };
}

let metricsStore: MetricsAccumulator = createEmptyMetrics();

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function pushSample(arr: number[], valueMs: number): void {
  if (!Number.isFinite(valueMs) || valueMs < 0) return;
  arr.push(valueMs);
  if (arr.length > MAX_LATENCY_SAMPLES) {
    arr.shift();
  }
}

function computeLatencyStats(samples: readonly number[]): YouTubeLatencyStats {
  if (samples.length === 0) {
    return { count: 0, p50Ms: 0, p95Ms: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => {
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return Math.round(sorted[idx] * 100) / 100;
  };
  return {
    count: sorted.length,
    p50Ms: percentile(50),
    p95Ms: percentile(95),
  };
}

export function getYouTubeValidationMetrics(): YouTubeValidationMetricsSnapshot {
  const cacheTotal = metricsStore.cacheHits + metricsStore.cacheMisses;
  const totalApi =
    metricsStore.searchApiRequests +
    metricsStore.videosApiRequests +
    metricsStore.iframeProbeRequests;
  const throughput =
    metricsStore.totalValidationWallMs > 0
      ? Math.round(
          (metricsStore.validatedTotal / (metricsStore.totalValidationWallMs / 1000)) *
            100,
        ) / 100
      : 0;
  return {
    searchApiLatencyMs: computeLatencyStats(metricsStore.searchApiSamples),
    metadataValidationLatencyMs: computeLatencyStats(
      metricsStore.metadataValidationSamples,
    ),
    iframeProbeLatencyMs: computeLatencyStats(metricsStore.iframeProbeSamples),
    searchToFirstValidLatencyMs: computeLatencyStats(
      metricsStore.searchToFirstValidSamples,
    ),
    cacheHits: metricsStore.cacheHits,
    cacheMisses: metricsStore.cacheMisses,
    cacheHitRate: cacheTotal > 0 ? metricsStore.cacheHits / cacheTotal : 0,
    apiRequestCount: {
      searchApiRequests: metricsStore.searchApiRequests,
      videosApiRequests: metricsStore.videosApiRequests,
      iframeProbeRequests: metricsStore.iframeProbeRequests,
      total: totalApi,
    },
    validatedTotal: metricsStore.validatedTotal,
    validCount: metricsStore.validCount,
    failedCount: metricsStore.failedCount,
    failureRate:
      metricsStore.validatedTotal > 0
        ? metricsStore.failedCount / metricsStore.validatedTotal
        : 0,
    validationThroughputPerSec: throughput,
  };
}

export function resetYouTubeValidationMetrics(): void {
  metricsStore = createEmptyMetrics();
}

export interface YouTubeApiHealthStatus {
  state: "ready" | "missing_key" | "quota_exceeded" | "api_error" | "unavailable";
  source: "runtime" | "env" | "none";
  detail: string | null;
  activeKeyId: string | null;
  configuredKeyCount: number;
  eligibleStandbyKeyCount: number;
  quotaExhaustedKeyCount: number;
  invalidKeyCount: number;
  errorKeyCount: number;
  keyStates: Array<{ id: string; label: string; state: YouTubeApiKeyState }>;
  failoverState: "idle" | "active" | "degraded" | "unavailable";
  lastFailoverReason: string | null;
  allEligibleCredentialsUnavailable: boolean;
}

const RUNTIME_API_KEY_PROJECT_STORAGE_KEY = "vikara.ytApiKeyProject.v1";

let lastApiErrorStatus: {
  kind: YouTubeValidationErrorKind;
  message: string;
  timestamp: number;
} | null = null;
let activeApiKeyId: string | null = null;
let failoverState: YouTubeApiHealthStatus["failoverState"] = "idle";
let lastFailoverReason: string | null = null;
let lastFailedQuotaProjectId: string | null = null;
let hasLastQuotaFailure = false;
const transientApiKeyStates = new Map<string, YouTubeApiKeyState>();

function getStorageItem(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function getRuntimeYouTubeApiKey(): string {
  return getStorageItem(RUNTIME_API_KEY_STORAGE_KEY).trim();
}

function normalizeQuotaProjectId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const projectId = value.trim();
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ? projectId : null;
}

function getRuntimeYouTubeApiKeyProject(): string | null {
  return normalizeQuotaProjectId(getStorageItem(RUNTIME_API_KEY_PROJECT_STORAGE_KEY));
}

function getEnvYouTubeApiKey(): string {
  return ((import.meta.env?.VITE_YOUTUBE_API_KEY as string | undefined) ?? "").trim();
}

function getEnvYouTubeApiKeyProject(): string | null {
  return normalizeQuotaProjectId(import.meta.env?.VITE_YOUTUBE_API_KEY_PROJECT_ID);
}

function getEnvYouTubeApiKeyPool(): Array<{
  id: string;
  label: string;
  key: string;
  quotaProjectId: string | null;
  disabled: boolean;
}> {
  const raw = (import.meta.env?.VITE_YOUTUBE_API_KEY_POOL as string | undefined) ?? "";
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const projectOccurrences = new Map<string, number>();
    return parsed.flatMap((entry, index) => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const key = typeof item.key === "string" ? item.key.trim() : "";
      if (!key) return [];
      const quotaProjectId = normalizeQuotaProjectId(item.quotaProjectId);
      let id = `pool:unmapped:${index + 1}`;
      if (quotaProjectId) {
        const occurrence = (projectOccurrences.get(quotaProjectId) ?? 0) + 1;
        projectOccurrences.set(quotaProjectId, occurrence);
        id = `pool:${quotaProjectId}:${occurrence}`;
      }
      return [{
        id,
        label: `Additional API Key ${index + 1}`,
        key,
        quotaProjectId,
        disabled: item.enabled === false || item.disabled === true,
      }];
    });
  } catch {
    return [];
  }
}

function readPersistedApiKeyStates(): Record<string, PersistedYouTubeApiKeyState> {
  const raw = getStorageItem(API_KEY_STATE_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, PersistedYouTubeApiKeyState>;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) =>
        value && (value.state === "QUOTA_EXHAUSTED" || value.state === "INVALID") &&
        Number.isFinite(value.stateChangedAt),
      ),
    );
  } catch {
    return {};
  }
}

function persistApiKeyState(id: string, state: YouTubeApiKeyState): void {
  if (typeof window === "undefined") return;
  const states = readPersistedApiKeyStates();
  if (state === "QUOTA_EXHAUSTED" || state === "INVALID") {
    states[id] = { state, stateChangedAt: Date.now() };
  } else {
    delete states[id];
  }
  try {
    if (Object.keys(states).length > 0) {
      window.localStorage.setItem(API_KEY_STATE_STORAGE_KEY, JSON.stringify(states));
    } else {
      window.localStorage.removeItem(API_KEY_STATE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors. No API key values are persisted here.
  }
}

function getConfiguredYouTubeApiKeys(): ManagedYouTubeApiKey[] {
  const configured: ManagedYouTubeApiKey[] = [];
  const runtimeKey = getRuntimeYouTubeApiKey();
  if (runtimeKey) {
    configured.push({
      id: "runtime-override",
      label: "Runtime override",
      key: runtimeKey,
      source: "runtime",
      quotaProjectId: getRuntimeYouTubeApiKeyProject(),
      disabled: false,
      state: "STANDBY",
      stateChangedAt: 0,
    });
  }

  const envKey = getEnvYouTubeApiKey();
  if (envKey) {
    const quotaProjectId = getEnvYouTubeApiKeyProject();
    configured.push({
      id: `env-default:${quotaProjectId ?? "unmapped"}`,
      label: "Default API Key",
      key: envKey,
      source: "env",
      quotaProjectId,
      disabled: false,
      state: "STANDBY",
      stateChangedAt: 0,
    });
  }

  for (const entry of getEnvYouTubeApiKeyPool()) {
    configured.push({
      ...entry,
      label: entry.label,
      source: "env",
      state: "STANDBY",
      stateChangedAt: 0,
    });
  }

  const deduped: ManagedYouTubeApiKey[] = [];
  for (const credential of configured) {
    const duplicate = deduped.find((entry) => entry.key === credential.key);
    if (!duplicate) {
      deduped.push(credential);
    } else {
      // Preserve the legacy priority while using explicitly supplied project identity.
      duplicate.quotaProjectId ??= credential.quotaProjectId;
      duplicate.disabled = duplicate.disabled && credential.disabled;
    }
  }

  const persisted = readPersistedApiKeyStates();
  for (const credential of deduped) {
    const saved = persisted[credential.id];
    const transient = transientApiKeyStates.get(credential.id);
    credential.state = credential.disabled
      ? "DISABLED"
      : transient ?? saved?.state ?? "STANDBY";
    credential.stateChangedAt = saved?.stateChangedAt ?? 0;
  }

  const current = deduped.find((entry) => entry.id === activeApiKeyId);
  if (current && !isUnavailableKeyState(current.state) && current.state === "STANDBY") {
    current.state = "ACTIVE";
  } else if (!current && activeApiKeyId !== null) {
    activeApiKeyId = null;
  }
  return deduped;
}

function isCurrentManagedCredential(key: ManagedYouTubeApiKey): boolean {
  return getConfiguredYouTubeApiKeys().some(
    (entry) => entry.id === key.id && entry.key === key.key,
  );
}

function isUnavailableKeyState(state: YouTubeApiKeyState): boolean {
  return state === "QUOTA_EXHAUSTED" || state === "INVALID" || state === "DISABLED";
}

function getEligibleStandbyKeys(
  failedKey: ManagedYouTubeApiKey,
  configured = getConfiguredYouTubeApiKeys(),
): ManagedYouTubeApiKey[] {
  if (!failedKey.quotaProjectId) return [];
  return configured.filter((entry) =>
    (entry.state === "STANDBY" || entry.state === "ERROR" || entry.state === "ACTIVE") &&
    entry.quotaProjectId !== null &&
    entry.quotaProjectId !== failedKey.quotaProjectId,
  );
}

function getNextPacificQuotaReset(timestamp: number): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  const nextDay = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + 1));
  const year = nextDay.getUTCFullYear();
  const month = String(nextDay.getUTCMonth() + 1).padStart(2, "0");
  const day = String(nextDay.getUTCDate()).padStart(2, "0");
  const approxMidnight = new Date(`${year}-${month}-${day}T00:00:00Z`);
  const offsetParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    timeZoneName: "shortOffset",
  }).formatToParts(approxMidnight);
  const offsetLabel = offsetParts.find((part) => part.type === "timeZoneName")?.value ?? "GMT-8";
  const offsetMatch = offsetLabel.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  const sign = offsetMatch?.[1] === "-" ? -1 : 1;
  const offsetMinutes = sign * ((Number(offsetMatch?.[2] ?? 8) * 60) + Number(offsetMatch?.[3] ?? 0));
  return Date.UTC(year, nextDay.getUTCMonth(), nextDay.getUTCDate()) - offsetMinutes * 60_000;
}

function getActiveManagedYouTubeApiKey(): ManagedYouTubeApiKey | null {
  const configured = getConfiguredYouTubeApiKeys();
  let active = configured.find((entry) => entry.id === activeApiKeyId);
  if (
    !active && activeApiKeyId === null && configured.length > 0 &&
    configured.every((entry) => isUnavailableKeyState(entry.state))
  ) {
    failoverState = "unavailable";
  }
  if (!active && failoverState === "unavailable") {
    const recovered = configured
      .filter((entry) =>
        entry.state === "QUOTA_EXHAUSTED" && entry.stateChangedAt > 0 &&
        Date.now() >= getNextPacificQuotaReset(entry.stateChangedAt),
      )
      .sort((a, b) => a.stateChangedAt - b.stateChangedAt);
    for (const entry of recovered) {
      transientApiKeyStates.delete(entry.id);
      persistApiKeyState(entry.id, "STANDBY");
      entry.state = "STANDBY";
    }
    const resetEligible = recovered[0];
    if (resetEligible) {
      activeApiKeyId = resetEligible.id;
      failoverState = "degraded";
      active = resetEligible;
    }
  }
  if (!active && failoverState === "idle") {
    const firstEnabled = configured.find((entry) => entry.state !== "DISABLED");
    if (firstEnabled?.state === "STANDBY" || firstEnabled?.state === "ERROR") {
      active = firstEnabled;
    } else if (firstEnabled?.state === "QUOTA_EXHAUSTED" && firstEnabled.quotaProjectId) {
      active = getEligibleStandbyKeys(firstEnabled, configured)[0] ?? null;
      if (active) {
        failoverState = "degraded";
        hasLastQuotaFailure = true;
        lastFailedQuotaProjectId = firstEnabled.quotaProjectId;
        lastFailoverReason = "quota state restored";
      }
    }
    if (active) {
      active.state = "ACTIVE";
      activeApiKeyId = active.id;
    }
  }
  return active && !isUnavailableKeyState(active.state) ? active : null;
}

function setManagedKeyState(key: ManagedYouTubeApiKey, state: YouTubeApiKeyState): void {
  transientApiKeyStates.set(key.id, state);
  persistApiKeyState(key.id, state);
  key.state = state;
}

function markManagedKeyError(key: ManagedYouTubeApiKey): void {
  if (!isCurrentManagedCredential(key)) return;
  const currentState = transientApiKeyStates.get(key.id) ?? readPersistedApiKeyStates()[key.id]?.state ?? key.state;
  if (currentState !== "QUOTA_EXHAUSTED" && currentState !== "INVALID") {
    setManagedKeyState(key, "ERROR");
    if (activeApiKeyId === null) activeApiKeyId = key.id;
  }
}

function markManagedKeyInvalid(key: ManagedYouTubeApiKey): void {
  if (!isCurrentManagedCredential(key)) return;
  setManagedKeyState(key, "INVALID");
  if (activeApiKeyId === key.id) activeApiKeyId = null;
  failoverState = "degraded";
}

function markManagedKeyHealthy(key: ManagedYouTubeApiKey): void {
  if (!isCurrentManagedCredential(key)) return;
  const currentState = transientApiKeyStates.get(key.id) ?? readPersistedApiKeyStates()[key.id]?.state;
  if (currentState === "QUOTA_EXHAUSTED" || currentState === "INVALID") return;
  transientApiKeyStates.delete(key.id);
  if (key.quotaProjectId) {
    for (const related of getConfiguredYouTubeApiKeys()) {
      if (related.id !== key.id && related.quotaProjectId === key.quotaProjectId && related.state === "QUOTA_EXHAUSTED") {
        transientApiKeyStates.delete(related.id);
        persistApiKeyState(related.id, "STANDBY");
      }
    }
  }
  persistApiKeyState(key.id, "STANDBY");
  key.state = "ACTIVE";
  activeApiKeyId = key.id;
  failoverState = failoverState === "active" ? "active" : "idle";
  lastApiErrorStatus = null;
}

function getYouTubeApiKey(): string {
  return getActiveManagedYouTubeApiKey()?.key ?? "";
}

function getUnavailableCredentialError(): {
  kind: YouTubeValidationErrorKind;
  message: string;
} {
  const health = getYouTubeApiHealthStatus();
  if (health.quotaExhaustedKeyCount > 0) {
    return {
      kind: "QUOTA_EXCEEDED",
      message: health.detail ?? "Tất cả khoá API khả dụng đã hết quota.",
    };
  }
  if (health.invalidKeyCount > 0) {
    return {
      kind: "API_ERROR",
      message: health.detail ?? "Khoá YouTube Data API không hợp lệ hoặc đã bị thu hồi.",
    };
  }
  return {
    kind: "MISSING_API_KEY",
    message: "Chưa cấu hình YouTube Data API để xác minh quyền nhúng và nội dung Karaoke.",
  };
}

export interface GuestServerYouTubeCredential {
  id: string;
  label: string;
  key: string;
  quotaProjectId: string | null;
  disabled: boolean;
}

/**
 * Ordered, usable credentials for the local QR guest server. The keys are sent
 * only to the Rust process over Tauri invoke and are never exposed to the guest page.
 */
export function getGuestServerYouTubeCredentials(): GuestServerYouTubeCredential[] {
  return getConfiguredYouTubeApiKeys()
    .filter((credential) =>
      !credential.disabled &&
      credential.key.length > 0 &&
      credential.state !== "QUOTA_EXHAUSTED" &&
      credential.state !== "INVALID",
    )
    .map((credential) => ({
      id: credential.id,
      label: credential.label,
      key: credential.key,
      quotaProjectId: credential.quotaProjectId,
      disabled: false,
    }));
}

export function getConfiguredYouTubeApiKeySource(): "runtime" | "env" | "none" {
  const active = getActiveManagedYouTubeApiKey();
  if (active) return active.source;
  if (getRuntimeYouTubeApiKey()) return "runtime";
  if (getEnvYouTubeApiKey() || getEnvYouTubeApiKeyPool().length > 0) return "env";
  return "none";
}

export function setRuntimeYouTubeApiKey(key: string, quotaProjectId?: string): void {
  const clean = key.trim();
  const existing = getRuntimeYouTubeApiKey();
  const existingProject = getRuntimeYouTubeApiKeyProject();
  const nextProject = normalizeQuotaProjectId(quotaProjectId);
  if (typeof window !== "undefined") {
    try {
      if (clean) {
        window.localStorage.setItem(RUNTIME_API_KEY_STORAGE_KEY, clean);
        if (nextProject) {
          window.localStorage.setItem(RUNTIME_API_KEY_PROJECT_STORAGE_KEY, nextProject);
        } else if (existing !== clean) {
          window.localStorage.removeItem(RUNTIME_API_KEY_PROJECT_STORAGE_KEY);
        }
      } else {
        window.localStorage.removeItem(RUNTIME_API_KEY_STORAGE_KEY);
        window.localStorage.removeItem(RUNTIME_API_KEY_PROJECT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  if (existing !== clean || existingProject !== nextProject) {
    transientApiKeyStates.delete("runtime-override");
    persistApiKeyState("runtime-override", "STANDBY");
  }
  activeApiKeyId = null;
  failoverState = "idle";
  lastFailoverReason = null;
  lastFailedQuotaProjectId = null;
  hasLastQuotaFailure = false;
  lastApiErrorStatus = null;
  searchCache.clear();
  persistSearchCache();
}

export function getYouTubeApiHealthStatus(): YouTubeApiHealthStatus {
  const active = getActiveManagedYouTubeApiKey();
  const configured = getConfiguredYouTubeApiKeys();
  const source = active?.source ?? (configured.some((entry) => entry.source === "runtime")
    ? "runtime"
    : configured.length > 0 ? "env" : "none");
  const eligibleStandbyKeyCount = failoverState === "unavailable"
    ? 0
    : active
      ? getEligibleStandbyKeys(active, configured).length
      : hasLastQuotaFailure
        ? lastFailedQuotaProjectId
          ? configured.filter((entry) =>
              entry.state === "STANDBY" && entry.quotaProjectId !== null &&
              entry.quotaProjectId !== lastFailedQuotaProjectId &&
              !configured.some((failed) => failed.state === "QUOTA_EXHAUSTED" && failed.quotaProjectId === entry.quotaProjectId),
            ).length
          : 0
        : configured.filter((entry) => entry.state === "STANDBY").length;
  const quotaExhaustedKeyCount = configured.filter((entry) => entry.state === "QUOTA_EXHAUSTED").length;
  const invalidKeyCount = configured.filter((entry) => entry.state === "INVALID").length;
  const errorKeyCount = configured.filter((entry) => entry.state === "ERROR").length;
  const hasUsableCredential = Boolean(active) || eligibleStandbyKeyCount > 0 ||
    (!hasLastQuotaFailure && configured.some((entry) => entry.state === "ERROR"));
  const allEligibleCredentialsUnavailable = configured.length > 0 && !hasUsableCredential;

  if (configured.length === 0) {
    return {
      state: "missing_key", source: "none",
      detail: "Chưa có khoá YouTube Data API để tìm kiếm và xác minh Karaoke.",
      activeKeyId: null, configuredKeyCount: 0, eligibleStandbyKeyCount: 0,
      quotaExhaustedKeyCount: 0, invalidKeyCount: 0, errorKeyCount: 0, keyStates: [],
      failoverState: "unavailable", lastFailoverReason,
      allEligibleCredentialsUnavailable: true,
    };
  }

  let state: YouTubeApiHealthStatus["state"] = "ready";
  let detail: string | null = null;
  if (allEligibleCredentialsUnavailable) {
    state = quotaExhaustedKeyCount > 0 ? "quota_exceeded" : "unavailable";
    detail = quotaExhaustedKeyCount > 0
      ? "Tất cả khoá có hạn ngạch phù hợp hiện không khả dụng. Kiểm tra cấu hình dự án/quota hoặc chờ quota được Google đặt lại."
      : "Không có khoá YouTube Data API khả dụng; kiểm tra khoá bị thu hồi hoặc đã tắt.";
  } else if (!active && invalidKeyCount > 0) {
    state = "api_error";
    detail = "Khoá YouTube Data API không hợp lệ hoặc đã bị thu hồi; không tự động chuyển khoá khi lỗi không phải quota.";
  } else if (lastApiErrorStatus?.kind === "API_ERROR" && Date.now() - lastApiErrorStatus.timestamp < 30 * 60 * 1000) {
    state = "api_error";
    detail = lastApiErrorStatus.message;
  } else if (failoverState === "active") {
    detail = `Đã chuyển sang khoá ${active?.label ?? "dự phòng"} sau lỗi quota (${lastFailoverReason ?? "quota"}).`;
  }

  return {
    state,
    source,
    detail,
    activeKeyId: active?.label ?? null,
    configuredKeyCount: configured.length,
    eligibleStandbyKeyCount,
    quotaExhaustedKeyCount,
    invalidKeyCount,
    errorKeyCount,
    keyStates: configured.map(({ id, label, state: keyState }) => ({ id: label || id, label, state: keyState })),
    failoverState: allEligibleCredentialsUnavailable ? "unavailable" : failoverState,
    lastFailoverReason,
    allEligibleCredentialsUnavailable,
  };
}

export function hasYouTubeApiKey(): boolean {
  return getConfiguredYouTubeApiKeys().length > 0;
}

function isConfirmedIneligibleStatus(status: YouTubeValidationStatus): boolean {
  return (
    status === "NOT_EMBEDDABLE" ||
    status === "UNAVAILABLE" ||
    status === "NOT_KARAOKE" ||
    status === "REJECTED"
  );
}

function getCacheTtlForResult(result: YouTubeVideoValidationResult): number {
  if (result.confirmedRestriction || isConfirmedIneligibleStatus(result.status)) {
    return RESTRICTION_CACHE_TTL_MS;
  }
  return VALID_CACHE_TTL_MS;
}

function hydrateSearchCache(): void {
  if (searchCacheHydrated || typeof window === "undefined") return;
  searchCacheHydrated = true;
  try {
    const raw = window.localStorage.getItem(SEARCH_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedSearchEntry>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.timestamp === "number" &&
        now - entry.timestamp < SEARCH_CACHE_TTL_MS &&
        entry.result &&
        Array.isArray(entry.result.songs)
      ) {
        searchCache.set(key, entry);
      }
    }
  } catch {
    // Ignore corrupted cache
  }
}

function persistSearchCache(): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const entries = [...searchCache.entries()]
      .filter(([, entry]) => now - entry.timestamp < SEARCH_CACHE_TTL_MS)
      .sort((a, b) => b[1].timestamp - a[1].timestamp)
      .slice(0, SEARCH_CACHE_MAX_ENTRIES);
    window.localStorage.setItem(
      SEARCH_CACHE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function hydrateValidationCache(): void {
  if (validationCacheHydrated || typeof window === "undefined") return;
  validationCacheHydrated = true;
  try {
    const raw = window.localStorage.getItem(VALIDATION_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedValidationEntry>;
    const now = Date.now();
    for (const [videoId, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.timestamp === "number" &&
        entry.result &&
        entry.result.videoId === videoId &&
        entry.result.status !== "UNVERIFIED" &&
        entry.result.status !== "PENDING_VALIDATION" &&
        (entry.result.status !== "VALID_KARAOKE" || entry.result.iframeVerified === true) &&
        now - entry.timestamp < getCacheTtlForResult(entry.result)
      ) {
        validationCache.set(videoId, entry);
      }
    }
  } catch {
    // Ignore corrupted validation cache
  }
}

function persistValidationCache(): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const entries = [...validationCache.entries()]
      .filter(
        ([, entry]) =>
          entry.result.status !== "UNVERIFIED" &&
          entry.result.status !== "PENDING_VALIDATION" &&
          (entry.result.status !== "VALID_KARAOKE" || entry.result.iframeVerified === true) &&
          now - entry.timestamp < getCacheTtlForResult(entry.result),
      )
      .sort((a, b) => b[1].timestamp - a[1].timestamp)
      .slice(0, VALIDATION_CACHE_MAX_ENTRIES);
    window.localStorage.setItem(
      VALIDATION_CACHE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearYouTubeCaches(): void {
  searchCache.clear();
  validationCache.clear();
  inFlightValidations.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(SEARCH_CACHE_STORAGE_KEY);
      window.localStorage.removeItem(VALIDATION_CACHE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

export function decodeHtmlEntities(input: string): string {
  if (!input) return "";
  return input
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number(dec)));
}

/**
 * Normalizes Vietnamese & international text for deterministic token/phrase matching.
 */
export function normalizeForClassification(input: string): string {
  if (!input) return "";
  return decodeHtmlEntities(input)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts an 11-character YouTube video ID from a pasted YouTube URL
 * (watch, youtu.be, embed, shorts, live) or a bare video ID.
 */
export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(
            trimmed,
          )
        ? `https://${trimmed}`
        : null;
    if (!withProtocol) return null;

    const url = new URL(withProtocol);
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be") {
      const seg = url.pathname.split("/").filter(Boolean)[0] ?? "";
      return YOUTUBE_ID_RE.test(seg) ? seg : null;
    }
    if (
      host.endsWith("youtube.com") ||
      host.endsWith("youtube-nocookie.com")
    ) {
      const v = url.searchParams.get("v");
      if (v && YOUTUBE_ID_RE.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === "embed" ||
          parts[0] === "shorts" ||
          parts[0] === "live" ||
          parts[0] === "v") &&
        YOUTUBE_ID_RE.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Parses an ISO 8601 YouTube duration string (e.g. "PT4M13S") into seconds.
 */
export function parseIsoDuration(iso?: string): number {
  if (!iso) return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Maps a validation result into the canonical 5-state validation lifecycle:
 * `PENDING` | `VALID_KARAOKE` | `INVALID` | `UNVERIFIED` | `EXPIRED`.
 */
export function toYouTubeValidationState(
  result: Pick<
    YouTubeVideoValidationResult,
    "status" | "iframeVerified" | "failureClass" | "needsRevalidation"
  >,
): YouTubeValidationState {
  if (result.status === "PENDING_VALIDATION") return "PENDING";
  if (isConfirmedIneligibleStatus(result.status)) return "INVALID";
  if (result.status === "VALID_KARAOKE") {
    if (result.needsRevalidation) return "EXPIRED";
    if (result.iframeVerified === true && !result.failureClass) {
      return "VALID_KARAOKE";
    }
    return "UNVERIFIED";
  }
  return "UNVERIFIED";
}

/**
 * Returns the live canonical validation state for a Video ID, explicitly
 * surfacing `PENDING` (in-flight job) and `EXPIRED` (past cache TTL).
 */
export function getYouTubeValidationState(
  videoId: string,
  nowMs = Date.now(),
): YouTubeValidationState {
  hydrateValidationCache();
  const cleanId = videoId.trim();
  if (!YOUTUBE_ID_RE.test(cleanId)) return "INVALID";
  if (inFlightValidations.has(cleanId)) return "PENDING";
  const entry = validationCache.get(cleanId);
  if (!entry) return "UNVERIFIED";
  if (nowMs - entry.timestamp >= getCacheTtlForResult(entry.result)) {
    return "EXPIRED";
  }
  return toYouTubeValidationState(entry.result);
}

/**
 * Single authoritative check for whether a Song is eligible to be displayed,
 * queued, or played in the Karaoke workflow.
 * Only `VALID_KARAOKE` (with official IFrame verification) may pass;
 * `PENDING`, `INVALID`, `UNVERIFIED`, and `EXPIRED` are strictly excluded.
 */
export function isSongEligibleForKaraoke(song: Song | null | undefined): boolean {
  if (!song) return false;
  if (song.source === "youtube" || Boolean(song.youtubeVideoId)) {
    const cleanId = song.youtubeVideoId?.trim();
    if (!cleanId || !YOUTUBE_ID_RE.test(cleanId)) return false;
    if (song.youtubeValidationStatus !== "VALID_KARAOKE") return false;
    if (
      song.youtubeValidationState &&
      song.youtubeValidationState !== "VALID_KARAOKE"
    ) {
      return false;
    }
    if (song.youtubeIframeVerified !== true) return false;
    if (song.youtubeFailureClass) return false;
    if (song.youtubeNeedsRevalidation) return false;
    const cached = getCachedYouTubeValidation(cleanId);
    if (
      cached &&
      (toYouTubeValidationState(cached) !== "VALID_KARAOKE" ||
        cached.status !== "VALID_KARAOKE" ||
        cached.iframeVerified !== true ||
        Boolean(cached.failureClass) ||
        cached.needsRevalidation)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Internal/operator diagnostic explanation for why a song is ineligible.
 * Never exposed to guest-facing views.
 */
export function getSongIneligibilityReason(song: Song): string {
  if (song.youtubeValidationReason) return song.youtubeValidationReason;
  switch (song.youtubeValidationStatus) {
    case "PENDING_VALIDATION":
      return "Đang xác minh tính hợp lệ của bản Karaoke.";
    case "NOT_KARAOKE":
      return "Nội dung không phải phiên bản Karaoke đạt chuẩn.";
    case "NOT_EMBEDDABLE":
      return "Video bị giới hạn phát nhúng trên trình phát tích hợp.";
    case "UNAVAILABLE":
      return "Video không còn khả dụng hoặc đang ở chế độ riêng tư.";
    case "REJECTED":
      return "Video không đáp ứng tiêu chuẩn phát Karaoke của hệ thống.";
    case "UNVERIFIED":
    default:
      return "Chưa thể xác minh trạng thái khả dụng của video này.";
  }
}

/**
 * Maps official YouTube IFrame Player API error codes to explicit validation statuses.
 */
export function mapYouTubePlayerErrorToStatus(
  code?: number,
): Exclude<YouTubeValidationStatus, "VALID_KARAOKE" | "PENDING_VALIDATION"> {
  switch (code) {
    case 101:
    case 150:
      return "NOT_EMBEDDABLE";
    case 100:
      return "UNAVAILABLE";
    case 2:
      return "REJECTED";
    case 5:
    case -1:
    default:
      return "UNVERIFIED";
  }
}

/**
 * Maps official YouTube IFrame Player API error codes to explicit eligibility failure classes.
 */
export function mapYouTubePlayerErrorToFailureClass(
  code?: number,
): YouTubeEligibilityFailureClass {
  switch (code) {
    case 101:
    case 150:
      return "IFRAME_PLAYBACK_RESTRICTED";
    case 100:
      return "VIDEO_UNAVAILABLE";
    case 5:
      return "TEMPORARY_NETWORK_OR_API_FAILURE";
    case 2:
    case -1:
    default:
      return "UNKNOWN_ELIGIBILITY";
  }
}

/**
 * Categorizes unexpected playback-time failures for concise operator diagnostics.
 */
export function categorizeYouTubePlaybackError(
  code?: number,
): YouTubePlaybackErrorCategory {
  if (code === 101 || code === 150) return "EMBEDDING_RESTRICTED";
  if (code === 100) return "UNAVAILABLE";
  return "TECHNICAL_FAILURE";
}

// ---------------------------------------------------------------------------
// Strict Karaoke Content Classification (Section 3)
// ---------------------------------------------------------------------------

const STRONG_EXCLUSION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  // Official Audio & original studio recordings
  { label: "official_audio", regex: /\b(?:official\s+audio|audio\s+official|official\s+track|audio\s+chinh\s+thuc|nhac\s+goc|ban\s+goc|original\s+mix|original\s+audio|studio\s+version|album\s+version|full\s+album|official\s+visualizer|visualizer|audio\s+version)\b/ },
  // Official Music Video / MV
  { label: "official_mv", regex: /\b(?:official\s+music\s+video|official\s+video|official\s+mv|official\s+m\s+v|music\s+video|mv\s+chinh\s+thuc|mv\s+ca\s+nhac|video\s+clip\s+chinh\s+thuc|mv)\b/ },
  // Live performances & concerts
  { label: "live_performance", regex: /\b(?:live\s+performance|live\s+session|live\s+concert|live\s+stage|live\s+show|liveshow|live\s+at|hat\s+live|bieu\s+dien\s+truc\s+tiep|concert|fancam|unplugged|phong\s+tra\s+live|may\s+lang\s+thang|in\s+the\s+moonlight|live\s+version|san\s+khau\s+live)\b/ },
  // Ordinary covers & acoustic covers
  { label: "cover", regex: /\b(?:cover|acoustic\s+cover|guitar\s+cover|piano\s+cover|violin\s+cover|sax\s+cover|saxophone\s+cover|flute\s+cover|fingerstyle|vocal\s+cover|hat\s+cover|song\s+ca\s+cover)\b/ },
  // Non-karaoke edits, compilations, tutorials, shorts, reactions
  { label: "non_karaoke_format", regex: /\b(?:piano\s+version|guitar\s+solo|violin\s+version|lullaby|music\s+box|study\s+music|relaxing\s+music|ambient|bgm|soundtrack|tutorial|lesson|how\s+to\s+play|guitar\s+tabs|sheet\s+music|synthesia|reaction|review|behind\s+the\s+scenes|making\s+of|teaser|trailer|shorts|speed\s+up|sped\s+up|slowed|nightcore|8d\s+audio|lofi|lo\s+fi|full\s+nonstop|dj\s+set|dj\s+mix|mashup|tuyen\s+tap|top\s+10|top\s+20|1\s+hour|1\s+tieng|tong\s+hop)\b/ },
  { label: "hashtag_shorts", regex: /#shorts\b/ },
];

const OFFICIAL_LYRIC_VIDEO_RE =
  /\b(?:official\s+lyrics?|lyrics?\s+video|vietsub|engsub|thuyet\s+minh|lyric\s+mv)\b/;

const ORDINARY_LYRIC_CUE_RE = /\b(?:lyrics?|loi\s+bai\s+hat)\b/;

const REMIX_CUE_RE = /\b(?:remix|vinahouse|nonstop|dj)\b/;

const ACOUSTIC_CUE_RE = /\bacoustic\b/;

const EXPLICIT_KARAOKE_RE =
  /\b(?:karaoke|ktv|sing\s+along\s+karaoke|karaoke\s+version|karaoke\s+backing\s+track|nhac\s+nen\s+karaoke|beat\s+karaoke)\b/;

const BACKING_TRACK_CUES: Array<{ label: string; regex: RegExp }> = [
  { label: "beat", regex: /\b(?:beat|beat\s+chuan|nhac\s+beat|beat\s+goc|beat\s+karaoke)\b/ },
  { label: "tone_key", regex: /\b(?:tone\s+(?:nam|nu|[a-g])|tong\s+(?:nam|nu)|giong\s+(?:nam|nu)|lower\s+key|higher\s+key|original\s+key|key\s+[a-g][#b]?m?)\b/ },
  { label: "backing_track", regex: /\b(?:backing\s+track|minus\s+one|no\s+vocals?|without\s+vocals?|nhac\s+nen|khong\s+loi|instrumental)\b/ },
  { label: "karaoke_production", regex: /\b(?:karaoke\s+(?:hd|chuan|goc|nhac\s+song|chu\s+chay|song\s+ca|tone|beat|version|lyrics?)|chu\s+chay|synchronized\s+lyrics?|sing\s+along|hat\s+karaoke|organ\s+karaoke|guitar\s+karaoke|piano\s+karaoke)\b/ },
  { label: "song_ca_duet", regex: /\b(?:song\s+ca|duet|nam\s+nu)\b/ },
];

const KARAOKE_CHANNEL_RE =
  /\b(?:karaoke|ktv|beat|sing\s*king|karafun|singsnap|zoom\s+karaoke|starmaker|yokara|ikara|nhac\s+nen|hoa\s+am|probeat|backing\s+track|minus\s+one|sing\s+along)\b/;

const DESCRIPTION_KARAOKE_CORROBORATION_RE =
  /\b(?:karaoke|beat|nhac\s+nen|khong\s+loi|backing\s+track|minus\s+one|no\s+vocals?|without\s+vocals?|tone\s+nam|tone\s+nu|giong\s+nam|giong\s+nu|sing\s+along|hat\s+karaoke|synchronized\s+lyrics?|chu\s+chay|ktv|instrumental)\b/;

const DESCRIPTION_ORIGINAL_RECORDING_RE =
  /^(?:provided\s+to\s+youtube\s+by|auto\s+generated\s+by\s+youtube)/;

/**
 * Classifies whether a YouTube video is genuinely intended for Karaoke singing
 * using multiple legitimate metadata signals (title, description, channel, tags,
 * liveBroadcastContent, duration).
 *
 * Rules:
 * - Strong exclusion signals (Official Audio, MV, Live, Cover, ordinary Lyrics,
 *   auto-generated album-cover Topic videos, unrelated instrumentals) -> NOT_KARAOKE.
 * - Bare "Karaoke" in title without any independent corroborating signal -> UNVERIFIED.
 * - Karaoke channel identity alone without karaoke title/content signals -> UNVERIFIED.
 * - Only videos with explicit Karaoke presentation AND independent corroborating
 *   evidence and zero exclusion signals -> KARAOKE.
 */
export function classifyKaraokeContent(input: {
  title?: string;
  description?: string;
  channelTitle?: string;
  tags?: string[];
  liveBroadcastContent?: string;
  durationSeconds?: number;
}): KaraokeClassificationResult {
  const rawTitle = input.title ? decodeHtmlEntities(input.title).trim() : "";
  const rawDesc = input.description ? decodeHtmlEntities(input.description).trim() : "";
  const rawChannel = input.channelTitle ? decodeHtmlEntities(input.channelTitle).trim() : "";
  const rawTags = Array.isArray(input.tags) ? input.tags : [];

  const normTitle = normalizeForClassification(rawTitle);
  const normDesc = normalizeForClassification(rawDesc);
  const normChannel = normalizeForClassification(rawChannel);
  const normTags = normalizeForClassification(rawTags.join(" "));

  const positiveSignals: string[] = [];
  const negativeSignals: string[] = [];

  if (!normTitle) {
    return {
      verdict: "UNVERIFIED",
      confidence: 0,
      reason: "Thiếu tiêu đề video để phân loại nội dung Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // 1. Live / upcoming broadcast streams are never pre-validated Karaoke tracks.
  if (
    input.liveBroadcastContent === "live" ||
    input.liveBroadcastContent === "upcoming"
  ) {
    negativeSignals.push("live_broadcast");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 1,
      reason: "Video phát trực tiếp (live stream) không phải bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // 2. Auto-generated "- Topic" channels / "Provided to YouTube by" album-cover original vocal tracks.
  if (
    /\s-\s*topic$/i.test(rawChannel) ||
    DESCRIPTION_ORIGINAL_RECORDING_RE.test(normDesc)
  ) {
    negativeSignals.push("topic_original_recording");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 1,
      reason: "Bản thu âm gốc tự động (album cover / Topic) không phải bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // 3. Duration sanity check (exclude shorts/teasers < 45s and long mixes/albums > 15m).
  if (typeof input.durationSeconds === "number" && input.durationSeconds > 0) {
    if (input.durationSeconds < 45) {
      negativeSignals.push("too_short");
      return {
        verdict: "NOT_KARAOKE",
        confidence: 0.95,
        reason: "Video quá ngắn để là một bản Karaoke hoàn chỉnh.",
        positiveSignals,
        negativeSignals,
      };
    }
    if (input.durationSeconds > 900) {
      negativeSignals.push("too_long_compilation");
      return {
        verdict: "NOT_KARAOKE",
        confidence: 0.9,
        reason: "Video quá dài (tuyển tập / album), không phải bài hát Karaoke đơn lẻ.",
        positiveSignals,
        negativeSignals,
      };
    }
  }

  // 4. Strong exclusion patterns in title (always reject, even if title misleadingly includes "Karaoke").
  for (const rule of STRONG_EXCLUSION_PATTERNS) {
    if (rule.regex.test(normTitle)) {
      negativeSignals.push(rule.label);
    }
  }
  if (negativeSignals.length > 0) {
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.95,
      reason: `Video bị loại vì thuộc nội dung không phải Karaoke (${negativeSignals.join(", ")}).`,
      positiveSignals,
      negativeSignals,
    };
  }

  // Also check explicit "Official Lyric Video" / "Vietsub" / "Engsub" in title.
  if (OFFICIAL_LYRIC_VIDEO_RE.test(normTitle)) {
    negativeSignals.push("official_lyric_or_sub");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.95,
      reason: "Video lời bài hát (Lyrics/Vietsub) không phải bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // Check first 240 chars of description for explicit Official MV / Official Audio declarations.
  const descLead = normDesc.slice(0, 240);
  if (
    /\b(?:official\s+music\s+video|official\s+audio|official\s+mv|mv\s+chinh\s+thuc)\b/.test(
      descLead,
    ) &&
    !EXPLICIT_KARAOKE_RE.test(descLead)
  ) {
    negativeSignals.push("desc_official_release");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.9,
      reason: "Mô tả xác nhận đây là bản phát hành MV/Audio chính thức.",
      positiveSignals,
      negativeSignals,
    };
  }

  // 5. Gather positive Karaoke signals.
  const titleHasExplicitKaraoke = EXPLICIT_KARAOKE_RE.test(normTitle);
  const descHasExplicitKaraoke = EXPLICIT_KARAOKE_RE.test(normDesc);
  const tagsHaveExplicitKaraoke = EXPLICIT_KARAOKE_RE.test(normTags);

  if (titleHasExplicitKaraoke) positiveSignals.push("title_karaoke");
  if (descHasExplicitKaraoke) positiveSignals.push("desc_karaoke");
  if (tagsHaveExplicitKaraoke) positiveSignals.push("tags_karaoke");

  const titleBackingCues: string[] = [];
  for (const cue of BACKING_TRACK_CUES) {
    if (cue.regex.test(normTitle)) {
      titleBackingCues.push(cue.label);
    }
  }
  if (/\([a-g][#b]?m?\)|\[[a-g][#b]?m?\]/i.test(rawTitle)) {
    titleBackingCues.push("musical_key_tag");
  }
  for (const cue of titleBackingCues) {
    positiveSignals.push(`title_${cue}`);
  }

  const isKaraokeChannel = KARAOKE_CHANNEL_RE.test(normChannel);
  if (isKaraokeChannel) {
    positiveSignals.push("karaoke_channel");
  }

  const descHasBackingCorroboration =
    normDesc.length >= 12 &&
    normDesc !== normTitle &&
    DESCRIPTION_KARAOKE_CORROBORATION_RE.test(normDesc);
  if (descHasBackingCorroboration) {
    positiveSignals.push("desc_backing_corroboration");
  }

  const tagsHaveBackingCorroboration =
    normTags.length > 0 && DESCRIPTION_KARAOKE_CORROBORATION_RE.test(normTags);
  if (tagsHaveBackingCorroboration) {
    positiveSignals.push("tags_backing_corroboration");
  }

  const hasExplicitKaraokePresentation =
    titleHasExplicitKaraoke || descHasExplicitKaraoke || tagsHaveExplicitKaraoke;

  // Count independent corroborating signals beyond the bare word "karaoke" in title.
  let corroborationCount = 0;
  if (titleBackingCues.length > 0) corroborationCount += 1;
  if (isKaraokeChannel) corroborationCount += 1;
  if (descHasBackingCorroboration) corroborationCount += 1;
  if (tagsHaveBackingCorroboration) corroborationCount += 1;

  // 6. Conditional exclusions when Karaoke backing-track evidence is absent:
  // Ordinary lyrics video (e.g. "Song Name (Lyrics)" or "Song Name - Lời bài hát")
  if (ORDINARY_LYRIC_CUE_RE.test(normTitle) && (!hasExplicitKaraokePresentation || corroborationCount === 0)) {
    negativeSignals.push("ordinary_lyrics_video");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.9,
      reason: "Video chỉ có lời bài hát (Lyrics), không xác nhận được nhạc nền Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // Ordinary acoustic / remix without explicit Karaoke backing-track confirmation
  if (ACOUSTIC_CUE_RE.test(normTitle) && (!hasExplicitKaraokePresentation || corroborationCount === 0)) {
    negativeSignals.push("ordinary_acoustic");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.85,
      reason: "Bản acoustic thông thường, không phải bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  if (REMIX_CUE_RE.test(normTitle) && (!hasExplicitKaraokePresentation || corroborationCount === 0)) {
    negativeSignals.push("non_karaoke_remix");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.85,
      reason: "Bản remix thông thường, không phải bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // Bare "instrumental" without explicit Karaoke presentation -> unrelated instrumental
  if (/\binstrumental\b/.test(normTitle) && !hasExplicitKaraokePresentation) {
    negativeSignals.push("unrelated_instrumental");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.85,
      reason: "Bản nhạc không lời (instrumental) không được xác nhận là bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // No Karaoke signals at all -> NOT_KARAOKE (ordinary music video / recording)
  if (!hasExplicitKaraokePresentation && titleBackingCues.length === 0 && !isKaraokeChannel) {
    negativeSignals.push("no_karaoke_signals");
    return {
      verdict: "NOT_KARAOKE",
      confidence: 0.85,
      reason: "Video không có dấu hiệu là phiên bản Karaoke.",
      positiveSignals,
      negativeSignals,
    };
  }

  // Explicit Karaoke presentation + at least one independent corroborating signal -> KARAOKE
  if (hasExplicitKaraokePresentation && corroborationCount >= 1) {
    const confidence = Math.min(1, 0.72 + corroborationCount * 0.08 + (titleHasExplicitKaraoke ? 0.08 : 0));
    return {
      verdict: "KARAOKE",
      confidence,
      reason: null,
      positiveSignals,
      negativeSignals,
    };
  }

  // Uncertain content type (e.g., bare "Karaoke" in title with no corroborating evidence,
  // or karaoke channel alone without karaoke title/description) -> UNVERIFIED (hidden).
  return {
    verdict: "UNVERIFIED",
    confidence: 0.4,
    reason: "Chưa đủ tín hiệu xác nhận chắc chắn đây là phiên bản Karaoke.",
    positiveSignals,
    negativeSignals,
  };
}

// ---------------------------------------------------------------------------
// Search Relevance Validation (Section 6)
// ---------------------------------------------------------------------------

const QUERY_STOP_WORDS = new Set([
  "karaoke",
  "ktv",
  "beat",
  "nhac",
  "bai",
  "hat",
  "version",
  "hd",
  "4k",
  "official",
  "tone",
  "tong",
  "nam",
  "nu",
  "chuan",
  "hay",
  "nhat",
  "song",
  "lyrics",
  "lyric",
  "instrumental",
  "backing",
  "track",
  "hot",
  "de",
  "ca",
  "chu",
  "chay",
  "goc",
  "moi",
  "full",
  "the",
  "and",
  "with",
  "for",
  "by",
  "of",
  "feat",
  "ft",
]);

const BROWSE_CATEGORY_KEYWORDS = new Set([
  "dam",
  "cuoi",
  "bolero",
  "tru",
  "tinh",
  "tre",
  "ballad",
  "song",
  "ca",
  "dan",
  "que",
  "huong",
  "remix",
  "soi",
  "dong",
  "xua",
  "indie",
  "quoc",
  "te",
]);

function extractMeaningfulTokens(input: string): string[] {
  const norm = normalizeForClassification(input);
  if (!norm) return [];
  return [...new Set(norm.split(" ").filter((t) => t.length >= 2 && !QUERY_STOP_WORDS.has(t)))];
}

function isGenreBrowseQuery(query: string): boolean {
  const norm = normalizeForClassification(query);
  const tokens = norm.split(" ").filter((t) => t.length >= 2 && !QUERY_STOP_WORDS.has(t));
  if (tokens.length === 0) return true;
  return tokens.every((token) => BROWSE_CATEGORY_KEYWORDS.has(token));
}

function parseQuerySongAndArtist(
  query: string,
  expectedArtist?: string,
): { songPart: string; artistPart: string } {
  if (expectedArtist && expectedArtist.trim()) {
    return { songPart: query.trim(), artistPart: expectedArtist.trim() };
  }
  // Support explicit "Song Title - Artist" separator
  const dashSplit = query.split(/\s+[-–—|]\s+/);
  if (dashSplit.length >= 2 && dashSplit[0].trim() && dashSplit[1].trim()) {
    return { songPart: dashSplit[0].trim(), artistPart: dashSplit[1].trim() };
  }
  return { songPart: query.trim(), artistPart: "" };
}

/**
 * Verifies that a validated Karaoke candidate actually matches the requested song
 * and artist (where available), distinguishing similar titles and rejecting unrelated tracks.
 */
export function evaluateSearchRelevance(
  query: string,
  candidate: {
    title?: string;
    description?: string;
    channelTitle?: string;
    tags?: string[];
  },
  expectedArtist?: string,
): SearchRelevanceResult {
  const normTitle = normalizeForClassification(candidate.title ?? "");
  const normMeta = normalizeForClassification(
    [
      candidate.title ?? "",
      candidate.description ?? "",
      candidate.channelTitle ?? "",
      ...(candidate.tags ?? []),
    ].join(" "),
  );

  if (!normTitle) {
    return { relevant: false, score: 0, reason: "Thiếu tiêu đề bài hát." };
  }

  const { songPart, artistPart } = parseQuerySongAndArtist(query, expectedArtist);
  const songTokens = extractMeaningfulTokens(songPart);
  const artistTokens = extractMeaningfulTokens(artistPart);

  // Category / genre browse query (e.g. "nhạc đám cưới", "bolero trữ tình")
  if (!artistPart && isGenreBrowseQuery(songPart)) {
    if (songTokens.length === 0) {
      return { relevant: true, score: 0.6, reason: null };
    }
    const matchedInTitle = songTokens.filter((t) => normTitle.includes(t)).length;
    const matchedInMeta = songTokens.filter((t) => normMeta.includes(t)).length;
    if (matchedInMeta === 0) {
      return {
        relevant: false,
        score: 0,
        reason: "Kết quả không khớp thể loại Karaoke đang tìm.",
      };
    }
    return {
      relevant: true,
      score: 0.55 + (matchedInTitle / songTokens.length) * 0.35 + (matchedInMeta / songTokens.length) * 0.1,
      reason: null,
    };
  }

  if (songTokens.length === 0) {
    return { relevant: true, score: 0.5, reason: null };
  }

  const titleWords = new Set(normTitle.split(" "));
  const metaWords = new Set(normMeta.split(" "));

  const countMatches = (tokens: string[], wordSet: Set<string>, haystack: string): number =>
    tokens.filter((token) => wordSet.has(token) || (token.length >= 4 && haystack.includes(token)))
      .length;

  const songTitleMatches = countMatches(songTokens, titleWords, normTitle);
  const songMetaMatches = countMatches(songTokens, metaWords, normMeta);
  const songTitleRatio = songTitleMatches / songTokens.length;
  const songMetaRatio = songMetaMatches / songTokens.length;

  const cleanSongPhrase = songTokens.join(" ");
  const exactPhraseInTitle =
    cleanSongPhrase.length >= 3 && normTitle.includes(cleanSongPhrase);

  let titleRelevant = false;
  if (exactPhraseInTitle) {
    titleRelevant = true;
  } else if (songTokens.length === 1) {
    titleRelevant = songTitleMatches === 1;
  } else if (songTokens.length === 2) {
    titleRelevant = songTitleMatches === 2 || (songTitleMatches >= 1 && songMetaMatches === 2);
  } else {
    titleRelevant = songTitleRatio >= 0.6 && songMetaRatio >= 0.75;
  }

  if (!titleRelevant) {
    return {
      relevant: false,
      score: songTitleRatio * 0.5,
      reason: "Tên bài hát không khớp đủ mức độ liên quan với từ khoá tìm kiếm.",
    };
  }

  // If artist was explicitly provided (via expectedArtist or "Title - Artist"),
  // require artist attribution match to avoid incorrect artist versions.
  let artistScore = 0;
  if (artistTokens.length > 0) {
    const artistMetaMatches = countMatches(artistTokens, metaWords, normMeta);
    const artistRatio = artistMetaMatches / artistTokens.length;
    const minArtistRatio = artistTokens.length === 1 ? 1 : 0.6;
    if (artistRatio < minArtistRatio) {
      return {
        relevant: false,
        score: songTitleRatio * 0.4,
        reason: "Ca sĩ của bản Karaoke không khớp với yêu cầu tìm kiếm.",
      };
    }
    artistScore = artistRatio * 0.25;
  }

  const score =
    (exactPhraseInTitle ? 0.35 : 0) +
    songTitleRatio * 0.4 +
    songMetaRatio * 0.15 +
    artistScore;

  return { relevant: true, score: Math.min(1, score), reason: null };
}

// ---------------------------------------------------------------------------
// Embeddability + Availability + Strict Karaoke Resource Evaluator (Sections 3, 4, 5)
// ---------------------------------------------------------------------------

/**
 * Pure evaluator for a YouTube Data API v3 `videos.list` resource.
 * Strictly enforces:
 * 1. Valid 11-char YouTube video ID.
 * 2. Official embeddability (`status.embeddable === true`), availability, privacy,
 *    age-restriction, and geographic region checks.
 * 3. Strict multi-signal Karaoke content classification.
 *
 * Only videos that pass BOTH embeddability/availability AND strict Karaoke
 * classification receive `VALID_KARAOKE`.
 */
export function evaluateYouTubeVideoResource(
  videoId: string,
  item: YtVideoItem | undefined,
  regionCode = DEFAULT_REGION_CODE,
): YouTubeVideoValidationResult {
  const validatedAt = new Date().toISOString();

  if (!YOUTUBE_ID_RE.test(videoId.trim())) {
    return {
      videoId,
      status: "REJECTED",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Mã video YouTube không hợp lệ (cần đúng 11 ký tự).",
      validatedAt,
      rightsReviewRequired: true,
      confirmedRestriction: true,
    };
  }

  if (!item) {
    return {
      videoId,
      status: "UNAVAILABLE",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Video không tồn tại, đã bị xoá hoặc đang ở chế độ riêng tư.",
      validatedAt,
      rightsReviewRequired: true,
      confirmedRestriction: true,
    };
  }

  const title = item.snippet?.title ? decodeHtmlEntities(item.snippet.title).trim() : undefined;
  const description = item.snippet?.description
    ? decodeHtmlEntities(item.snippet.description).trim()
    : undefined;
  const channelTitle = item.snippet?.channelTitle
    ? decodeHtmlEntities(item.snippet.channelTitle).trim()
    : undefined;
  const tags = Array.isArray(item.snippet?.tags) ? item.snippet?.tags : undefined;
  const thumbnailUrl =
    item.snippet?.thumbnails?.medium?.url ??
    item.snippet?.thumbnails?.high?.url ??
    item.snippet?.thumbnails?.default?.url;
  const durationSeconds = parseIsoDuration(item.contentDetails?.duration);

  const baseMeta = {
    validatedAt,
    rightsReviewRequired: true,
    durationSeconds,
    title,
    description,
    channelTitle,
    tags,
    thumbnailUrl,
  };

  const status = item.status;
  if (!status) {
    return {
      videoId,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      iframeVerified: false,
      reason: "Không có dữ liệu trạng thái phát nhúng từ YouTube Data API.",
      ...baseMeta,
    };
  }

  if (status.uploadStatus === "deleted") {
    return {
      videoId,
      status: "UNAVAILABLE",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Video đã bị xoá khỏi YouTube.",
      confirmedRestriction: true,
      ...baseMeta,
    };
  }

  if (status.uploadStatus === "rejected" || status.uploadStatus === "failed") {
    return {
      videoId,
      status: "REJECTED",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Video bị YouTube từ chối hoặc xử lý thất bại.",
      confirmedRestriction: true,
      ...baseMeta,
    };
  }

  if (status.privacyStatus === "private") {
    return {
      videoId,
      status: "UNAVAILABLE",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Video đang ở chế độ riêng tư trên YouTube.",
      confirmedRestriction: true,
      ...baseMeta,
    };
  }

  if (status.embeddable === false) {
    return {
      videoId,
      status: "NOT_EMBEDDABLE",
      failureClass: "EMBEDDING_DISABLED",
      iframeVerified: false,
      reason: "Video bị tắt quyền phát nhúng (status.embeddable = false).",
      confirmedRestriction: true,
      ...baseMeta,
    };
  }

  if (typeof status.embeddable !== "boolean") {
    return {
      videoId,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      iframeVerified: false,
      reason: "Thiếu thông tin xác nhận quyền phát nhúng (status.embeddable).",
      ...baseMeta,
    };
  }

  if (item.contentDetails?.contentRating?.ytRating === "ytAgeRestricted") {
    return {
      videoId,
      status: "UNAVAILABLE",
      failureClass: "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      reason: "Video bị giới hạn độ tuổi nên không đủ điều kiện phát nhúng.",
      confirmedRestriction: true,
      ...baseMeta,
    };
  }

  const regionRestriction = item.contentDetails?.regionRestriction;
  if (regionRestriction) {
    const blocked = regionRestriction.blocked ?? [];
    const allowed = regionRestriction.allowed;
    if (
      blocked.includes(regionCode) ||
      (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(regionCode))
    ) {
      return {
        videoId,
        status: "UNAVAILABLE",
        failureClass: "VIDEO_UNAVAILABLE",
        iframeVerified: false,
        reason: `Video bị giới hạn khu vực phát (${regionCode}).`,
        confirmedRestriction: true,
        ...baseMeta,
      };
    }
  }

  if (
    status.privacyStatus &&
    status.privacyStatus !== "public" &&
    status.privacyStatus !== "unlisted"
  ) {
    return {
      videoId,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      iframeVerified: false,
      reason: `Trạng thái hiển thị video không xác định (${status.privacyStatus}).`,
      ...baseMeta,
    };
  }

  // Embeddability & availability passed — now run strict Karaoke content classification.
  const classification = classifyKaraokeContent({
    title,
    description,
    channelTitle,
    tags,
    liveBroadcastContent: item.snippet?.liveBroadcastContent,
    durationSeconds,
  });

  if (classification.verdict === "NOT_KARAOKE") {
    return {
      videoId,
      status: "NOT_KARAOKE",
      failureClass: null,
      iframeVerified: false,
      reason: classification.reason,
      confirmedRestriction: true,
      karaokeConfidence: classification.confidence,
      ...baseMeta,
    };
  }

  if (classification.verdict === "UNVERIFIED") {
    return {
      videoId,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      iframeVerified: false,
      reason: classification.reason,
      karaokeConfidence: classification.confidence,
      ...baseMeta,
    };
  }

  return {
    videoId,
    status: "VALID_KARAOKE",
    failureClass: null,
    iframeVerified: false,
    reason: null,
    karaokeConfidence: classification.confidence,
    needsRevalidation: false,
    confirmedRestriction: false,
    ...baseMeta,
  };
}

// ---------------------------------------------------------------------------
// Cache & Playback-Time Revalidation Helpers (Sections 7, 8, 11)
// ---------------------------------------------------------------------------

/**
 * Records a playback-time failure (e.g., YouTube IFrame error 100/101/150/2/5)
 * so a previously valid video immediately stops being treated as playable
 * and is purged from cached search results.
 */
export function invalidateYouTubeVideoValidation(
  videoId: string,
  status: Exclude<YouTubeValidationStatus, "VALID_KARAOKE" | "PENDING_VALIDATION">,
  reason: string,
  failureClass?: YouTubeEligibilityFailureClass | null,
): YouTubeVideoValidationResult {
  hydrateValidationCache();
  const cleanId = videoId.trim();
  const existing = validationCache.get(cleanId)?.result;
  const confirmedRestriction = isConfirmedIneligibleStatus(status);
  const resolvedFailureClass: YouTubeEligibilityFailureClass | null =
    failureClass !== undefined
      ? failureClass
      : status === "NOT_EMBEDDABLE"
        ? "IFRAME_PLAYBACK_RESTRICTED"
        : status === "UNAVAILABLE"
          ? "VIDEO_UNAVAILABLE"
          : status === "UNVERIFIED"
            ? "UNKNOWN_ELIGIBILITY"
            : null;
  const updated: YouTubeVideoValidationResult = {
    videoId: cleanId,
    status,
    failureClass: resolvedFailureClass,
    iframeVerified: false,
    reason,
    validatedAt: new Date().toISOString(),
    rightsReviewRequired: true,
    needsRevalidation: true,
    confirmedRestriction,
    durationSeconds: existing?.durationSeconds,
    title: existing?.title,
    description: existing?.description,
    channelTitle: existing?.channelTitle,
    tags: existing?.tags,
    thumbnailUrl: existing?.thumbnailUrl,
  };

  if (confirmedRestriction) {
    validationCache.set(cleanId, { timestamp: Date.now(), result: updated });
    persistValidationCache();
  } else {
    // Temporary technical failure: remove stale VALID_KARAOKE cache entry so next check revalidates.
    validationCache.delete(cleanId);
    persistValidationCache();
  }

  // Remove invalidated video from cached search results immediately.
  let searchCacheMutated = false;
  for (const [, entry] of searchCache.entries()) {
    const beforeLen = entry.result.songs.length;
    entry.result.songs = entry.result.songs.filter(
      (s) => s.youtubeVideoId !== cleanId,
    );
    if (entry.result.songs.length !== beforeLen) {
      searchCacheMutated = true;
    }
  }
  if (searchCacheMutated) {
    persistSearchCache();
  }

  return updated;
}

export function getCachedYouTubeValidation(
  videoId: string,
): YouTubeVideoValidationResult | null {
  hydrateValidationCache();
  const cleanId = videoId.trim();
  const entry = validationCache.get(cleanId);
  if (!entry) return null;
  if (Date.now() - entry.timestamp >= getCacheTtlForResult(entry.result)) {
    validationCache.delete(cleanId);
    return null;
  }
  return entry.result;
}

/**
 * Seeds a confirmed restriction (e.g., restored from SQLite app_meta) into the
 * runtime validation cache without allowing stale VALID_KARAOKE data to override it.
 */
export function seedConfirmedRestrictionInCache(
  videoId: string,
  status: Exclude<YouTubeValidationStatus, "VALID_KARAOKE" | "PENDING_VALIDATION" | "UNVERIFIED">,
  reason: string | null,
  validatedAt?: string | null,
  failureClass?: YouTubeEligibilityFailureClass | null,
): void {
  hydrateValidationCache();
  const cleanId = videoId.trim();
  if (!YOUTUBE_ID_RE.test(cleanId)) return;
  const existing = validationCache.get(cleanId)?.result;
  if (existing?.confirmedRestriction) return;
  const resolvedFailureClass: YouTubeEligibilityFailureClass | null =
    failureClass !== undefined
      ? failureClass
      : status === "NOT_EMBEDDABLE"
        ? "IFRAME_PLAYBACK_RESTRICTED"
        : status === "UNAVAILABLE"
          ? "VIDEO_UNAVAILABLE"
          : null;
  validationCache.set(cleanId, {
    timestamp: Date.now(),
    result: {
      videoId: cleanId,
      status,
      failureClass: resolvedFailureClass,
      iframeVerified: false,
      reason,
      validatedAt: validatedAt || new Date().toISOString(),
      rightsReviewRequired: true,
      needsRevalidation: true,
      confirmedRestriction: true,
    },
  });
}

// ---------------------------------------------------------------------------
// Song Mapping Helpers
// ---------------------------------------------------------------------------

function guessGenre(title: string): Genre {
  const lower = title.toLowerCase();
  if (lower.includes("đám cưới") || lower.includes("nhạc cưới") || lower.includes("hôn lễ")) {
    return "Nhạc cưới";
  }
  if (lower.includes("remix") || lower.includes("nonstop") || lower.includes("sôi động")) {
    return "Remix";
  }
  if (lower.includes("song ca") || lower.includes("duet")) return "Song ca";
  if (lower.includes("bolero") || lower.includes("trữ tình")) return "Bolero";
  if (
    lower.includes("dân ca") ||
    lower.includes("dan ca") ||
    lower.includes("quê hương")
  ) {
    return "Dân ca";
  }
  if (lower.includes("ballad")) return "Ballad";
  if (lower.includes("indie")) return "Indie";
  if (lower.includes("english") || lower.includes("us-uk")) return "Quốc tế";
  return "Pop";
}

function detectVoice(title: string): Song["voice"] {
  const lower = title.toLowerCase();
  if (lower.includes("song ca") || lower.includes("duet") || lower.includes("nam nữ")) {
    return "Song ca";
  }
  if (lower.includes("tone nữ") || lower.includes("tone nu") || lower.includes("giọng nữ")) {
    return "Nữ";
  }
  return "Nam";
}

function detectKey(title: string): string {
  const parenMatch = title.match(/[([]([A-G][#b]?m?)[)\]]/);
  if (parenMatch) return parenMatch[1];
  const toneMatch = title.match(/\btone\s+(?:nam|nữ|nu)?\s*([A-G][#b]?m?)\b/i);
  if (toneMatch) return toneMatch[1];
  return "C";
}

function toYouTubeSong(
  videoId: string,
  title: string,
  channelTitle: string,
  durationSeconds: number,
  validation: YouTubeVideoValidationResult,
  thumbnailUrl?: string,
): Song {
  const cleanTitle = decodeHtmlEntities(title).trim() || `YouTube ${videoId}`;
  const cleanArtist = decodeHtmlEntities(channelTitle).trim() || "YouTube Karaoke";
  const validationState = toYouTubeValidationState(validation);
  return {
    id: `yt-${videoId}`,
    code: `YT-${videoId.slice(0, 6).toUpperCase()}`,
    title: cleanTitle,
    artist: cleanArtist,
    duration: durationSeconds > 0 ? durationSeconds : 240,
    genre: guessGenre(cleanTitle),
    voice: detectVoice(cleanTitle),
    key: detectKey(cleanTitle),
    topHit: validationState === "VALID_KARAOKE",
    youtubeVideoId: videoId,
    thumbnailUrl:
      thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    source: "youtube",
    youtubeValidationStatus: validation.status,
    youtubeValidationState: validationState,
    youtubeFailureClass: validation.failureClass ?? null,
    youtubeIframeVerified: validation.iframeVerified === true,
    youtubeValidationReason: validation.reason,
    youtubeValidatedAt: validation.validatedAt,
    youtubeNeedsRevalidation: validation.needsRevalidation ?? false,
    youtubeRightsReviewRequired: validation.rightsReviewRequired,
  };
}

// ---------------------------------------------------------------------------
// Official YouTube Data API Transport & Error Classification (Section 12)
// ---------------------------------------------------------------------------

function getApiErrorReasons(payload: YtApiErrorPayload | null): string[] {
  return (payload?.error?.errors ?? [])
    .map((error) => error.reason)
    .filter((reason): reason is string => Boolean(reason));
}

function isQuotaError(payload: YtApiErrorPayload | null): boolean {
  return getApiErrorReasons(payload).some((reason) =>
    reason === "quotaExceeded" || reason === "dailyLimitExceeded",
  );
}

function isInvalidCredentialError(payload: YtApiErrorPayload | null): boolean {
  return getApiErrorReasons(payload).includes("keyInvalid");
}

function classifyApiError(
  status: number,
  payload: YtApiErrorPayload | null,
): { kind: YouTubeValidationErrorKind; message: string } {
  let result: { kind: YouTubeValidationErrorKind; message: string };
  if (isQuotaError(payload)) {
    result = {
      kind: "QUOTA_EXCEEDED",
      message:
        "Dịch vụ tìm kiếm Karaoke tạm thời đạt giới hạn lượt truy cập trong ngày. Vui lòng thử lại sau.",
    };
  } else if (status === 400 || status === 403) {
    result = {
      kind: "API_ERROR",
      message:
        "Dịch vụ tìm kiếm và xác minh Karaoke tạm thời gián đoạn. Vui lòng kiểm tra khoá API hoặc thử lại sau.",
    };
  } else {
    result = {
      kind: "API_ERROR",
      message:
        "Dịch vụ tìm kiếm Karaoke tạm thời không phản hồi. Vui lòng thử lại sau.",
    };
  }
  lastApiErrorStatus = {
    kind: result.kind,
    message: result.message,
    timestamp: Date.now(),
  };
  return result;
}

async function fetchWithTimeout(
  url: string,
  signal?: AbortSignal,
  timeoutMs = VALIDATION_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

type YouTubeApiRequestKind = "search" | "videos";

interface YouTubeApiFetchResult {
  response: Response;
  payload: YtApiErrorPayload | null;
  credential: ManagedYouTubeApiKey;
}

function getRequestCredential(apiKey: string): ManagedYouTubeApiKey {
  const configured = getConfiguredYouTubeApiKeys();
  const matched = configured.find((entry) => entry.key === apiKey);
  if (matched) return matched;
  return {
    id: "request-override",
    label: "request-override",
    key: apiKey,
    source: "runtime",
    quotaProjectId: null,
    disabled: false,
    state: "ACTIVE",
    stateChangedAt: 0,
  };
}

function getQuotaFailoverCandidate(
  failed: ManagedYouTubeApiKey,
  attemptedIds: Set<string>,
): ManagedYouTubeApiKey | null {
  if (!failed.quotaProjectId) return null;
  const configured = getConfiguredYouTubeApiKeys();
  const current = configured.find((entry) => entry.id === activeApiKeyId);
  if (
    current && !attemptedIds.has(current.id) &&
    current.quotaProjectId !== null && current.quotaProjectId !== failed.quotaProjectId &&
    !isUnavailableKeyState(current.state)
  ) {
    current.state = "ACTIVE";
    return current;
  }
  return getEligibleStandbyKeys(failed, configured).find((entry) =>
    !attemptedIds.has(entry.id) &&
    (entry.state === "STANDBY" || entry.state === "ERROR" || entry.state === "ACTIVE"),
  ) ?? null;
}

function markProjectQuotaExhausted(
  key: ManagedYouTubeApiKey,
  reason: string,
): void {
  const configured = getConfiguredYouTubeApiKeys();
  const currentKey = configured.find((entry) => entry.id === key.id && entry.key === key.key);
  if (!currentKey) return;
  const projectKeys = currentKey.quotaProjectId
    ? configured.filter((entry) => entry.quotaProjectId === currentKey.quotaProjectId)
    : [currentKey];
  for (const projectKey of projectKeys) {
    const currentState = transientApiKeyStates.get(projectKey.id) ?? readPersistedApiKeyStates()[projectKey.id]?.state;
    if (currentState !== "INVALID") {
      setManagedKeyState(projectKey, "QUOTA_EXHAUSTED");
    }
  }
  if (activeApiKeyId && projectKeys.some((entry) => entry.id === activeApiKeyId)) {
    activeApiKeyId = null;
  }
  lastFailoverReason = reason;
  lastFailedQuotaProjectId = key.quotaProjectId;
  hasLastQuotaFailure = true;
  failoverState = "degraded";
}

async function fetchYouTubeApiWithFailover(
  url: string,
  apiKey: string,
  kind: YouTubeApiRequestKind,
  signal?: AbortSignal,
  timeoutMs = VALIDATION_TIMEOUT_MS,
): Promise<YouTubeApiFetchResult> {
  let credential = getRequestCredential(apiKey);
  const attemptedIds = new Set<string>();
  let attempts = 0;

  if (isUnavailableKeyState(credential.state)) {
    const next = getQuotaFailoverCandidate(credential, attemptedIds);
    if (next) credential = next;
  } else if (activeApiKeyId && activeApiKeyId !== credential.id) {
    const current = getConfiguredYouTubeApiKeys().find((entry) => entry.id === activeApiKeyId);
    if (
      current && !isUnavailableKeyState(current.state) &&
      current.quotaProjectId !== null && credential.quotaProjectId !== null &&
      current.quotaProjectId !== credential.quotaProjectId
    ) {
      credential = current;
    }
  }

  while (attempts < MAX_FAILOVER_ATTEMPTS) {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    if (attemptedIds.has(credential.id)) break;
    attemptedIds.add(credential.id);
    attempts += 1;

    const requestUrl = new URL(url);
    requestUrl.searchParams.set("key", credential.key);
    if (kind === "search") metricsStore.searchApiRequests += 1;
    else metricsStore.videosApiRequests += 1;

    let response: Response;
    try {
      response = await fetchWithTimeout(requestUrl.toString(), signal, timeoutMs);
    } catch (err) {
      if (!signal?.aborted) markManagedKeyError(credential);
      throw err;
    }

    if (response.ok) {
      markManagedKeyHealthy(credential);
      return { response, payload: null, credential };
    }

    const payload = (await response.clone().json().catch(() => null)) as YtApiErrorPayload | null;
    const reasons = getApiErrorReasons(payload);
    if (isInvalidCredentialError(payload)) {
      markManagedKeyInvalid(credential);
      classifyApiError(response.status, payload);
      return { response, payload, credential };
    }

    if (isQuotaError(payload)) {
      if (!isCurrentManagedCredential(credential)) {
        return { response, payload, credential };
      }
      markProjectQuotaExhausted(credential, reasons.join(", ") || "quotaExceeded");
      const next = getQuotaFailoverCandidate(credential, attemptedIds);
      if (attempts >= MAX_FAILOVER_ATTEMPTS && next && !signal?.aborted) {
        // Defer the untried credential to the next operation rather than exceeding this request's bound.
        next.state = "ACTIVE";
        activeApiKeyId = next.id;
        failoverState = "active";
        lastFailoverReason = "attempt limit reached; continuing on next request";
      }
      if (!next || attempts >= MAX_FAILOVER_ATTEMPTS || signal?.aborted) {
        const health = getYouTubeApiHealthStatus();
        if (health.allEligibleCredentialsUnavailable) {
          failoverState = "unavailable";
          lastApiErrorStatus = {
            kind: "QUOTA_EXCEEDED",
            message: health.detail ?? "Tất cả khoá API khả dụng đã hết quota.",
            timestamp: Date.now(),
          };
        } else {
          classifyApiError(response.status, payload);
        }
        return { response, payload, credential };
      }
      next.state = "ACTIVE";
      activeApiKeyId = next.id;
      failoverState = "active";
      lastFailoverReason = reasons.join(", ") || "quotaExceeded";
      credential = next;
      continue;
    }

    markManagedKeyError(credential);
    classifyApiError(response.status, payload);
    return { response, payload, credential };
  }

  throw new YouTubeServiceError(
    "QUOTA_EXCEEDED",
    "Đã dừng thử lại sau khi đạt giới hạn chuyển khoá API an toàn.",
  );
}

// ---------------------------------------------------------------------------
// Background Validation Service (Sections 2, 4, 7, 12)
// ---------------------------------------------------------------------------

export interface ValidateYouTubeOptions {
  apiKey?: string;
  forceRefresh?: boolean;
  regionCode?: string;
  signal?: AbortSignal;
  iframeProbe?: YouTubeIframeProbeFn;
  probeTimeoutMs?: number;
  probeConcurrency?: number;
  /**
   * Internal optimization for `searchYouTubeSongs`: defers the official IFrame
   * Player API probe until after search relevance filtering so irrelevant videos
   * are not probed. Unprobed results always keep `iframeVerified: false` and are
   * NEVER cached as valid or considered eligible by `isSongEligibleForKaraoke`.
   */
  skipIframeProbe?: boolean;
}

/**
 * Merges an official YouTube IFrame Player API probe verdict onto a metadata-checked
 * validation result. Unknown eligibility is never treated as valid.
 */
export function applyIframeProbeResult(
  base: YouTubeVideoValidationResult,
  probe: YouTubeIframeProbeResult,
): YouTubeVideoValidationResult {
  const validatedAt = new Date().toISOString();
  if (probe.playable && probe.status === "PLAYABLE") {
    return {
      ...base,
      status: "VALID_KARAOKE",
      failureClass: null,
      iframeVerified: true,
      errorKind: null,
      reason: null,
      validatedAt,
      needsRevalidation: false,
      confirmedRestriction: false,
    };
  }
  if (probe.status === "NOT_EMBEDDABLE") {
    return {
      ...base,
      status: "NOT_EMBEDDABLE",
      failureClass: probe.failureClass ?? "IFRAME_PLAYBACK_RESTRICTED",
      iframeVerified: false,
      errorKind: null,
      reason:
        probe.reason ||
        "Trình phát YouTube IFrame xác nhận video bị giới hạn phát nhúng.",
      validatedAt,
      needsRevalidation: true,
      confirmedRestriction: true,
    };
  }
  if (probe.status === "UNAVAILABLE") {
    return {
      ...base,
      status: "UNAVAILABLE",
      failureClass: probe.failureClass ?? "VIDEO_UNAVAILABLE",
      iframeVerified: false,
      errorKind: null,
      reason:
        probe.reason ||
        "Trình phát YouTube IFrame xác nhận video không còn khả dụng.",
      validatedAt,
      needsRevalidation: true,
      confirmedRestriction: true,
    };
  }
  return {
    ...base,
    status: "UNVERIFIED",
    failureClass: probe.failureClass ?? "UNKNOWN_ELIGIBILITY",
    iframeVerified: false,
    errorKind: probe.errorKind ?? null,
    reason:
      probe.reason ||
      "Không thể xác nhận khả năng phát nhúng qua YouTube IFrame Player API.",
    validatedAt,
    needsRevalidation: true,
    confirmedRestriction: false,
  };
}

function shouldPersistValidationResult(
  result: YouTubeVideoValidationResult,
): boolean {
  if (
    result.status === "UNVERIFIED" ||
    result.status === "PENDING_VALIDATION"
  ) {
    return false;
  }
  if (result.status === "VALID_KARAOKE") {
    return result.iframeVerified === true;
  }
  return true;
}

/**
 * Validates one or more YouTube video IDs via BOTH:
 * 1. Official YouTube Data API v3 (`videos.list` with `part=snippet,contentDetails,status`)
 * 2. Official YouTube IFrame Player API embedded playback probe
 *
 * - Missing API key, quota exhaustion, timeouts, network errors, or unknown
 *   eligibility ALWAYS yield `UNVERIFIED`, never `VALID_KARAOKE`.
 * - `status.embeddable === false` yields `NOT_EMBEDDABLE` (`EMBEDDING_DISABLED`).
 * - Official IFrame Player API errors 101/150 yield `NOT_EMBEDDABLE` (`IFRAME_PLAYBACK_RESTRICTED`).
 * - Deleted/private/age-restricted/region-blocked/IFrame 100 videos yield `UNAVAILABLE` (`VIDEO_UNAVAILABLE`).
 * - Non-Karaoke content (Official Audio, MV, Lyrics, Live, Cover, etc.) yields `NOT_KARAOKE`.
 * - Deduplicates video IDs and coalesces concurrent in-flight validations.
 */
export async function validateYouTubeVideos(
  videoIds: readonly string[],
  options: ValidateYouTubeOptions = {},
): Promise<Map<string, YouTubeVideoValidationResult>> {
  hydrateValidationCache();
  const regionCode = options.regionCode ?? DEFAULT_REGION_CODE;
  const results = new Map<string, YouTubeVideoValidationResult>();
  const toFetch: string[] = [];
  const pendingWaiters: Array<Promise<void>> = [];

  for (const rawId of videoIds) {
    const id = rawId.trim();
    if (!id) continue;
    if (!YOUTUBE_ID_RE.test(id)) {
      results.set(id, evaluateYouTubeVideoResource(id, undefined, regionCode));
      continue;
    }

    if (!options.forceRefresh) {
      const cached = getCachedYouTubeValidation(id);
      if (
        cached &&
        !cached.needsRevalidation &&
        (cached.status !== "VALID_KARAOKE" || cached.iframeVerified === true)
      ) {
        metricsStore.cacheHits += 1;
        results.set(id, cached);
        continue;
      }
      // Confirmed runtime restrictions are never silently overridden by stale cache.
      if (cached && cached.confirmedRestriction && isConfirmedIneligibleStatus(cached.status)) {
        metricsStore.cacheHits += 1;
        results.set(id, cached);
        continue;
      }
      const existingFlight = inFlightValidations.get(id);
      if (existingFlight && !options.skipIframeProbe) {
        metricsStore.cacheHits += 1;
        pendingWaiters.push(
          existingFlight.then((res) => {
            results.set(id, res);
          }),
        );
        continue;
      }
    }

    if (!toFetch.includes(id)) {
      metricsStore.cacheMisses += 1;
      toFetch.push(id);
    }
  }

  if (toFetch.length > 0) {
    const apiKey = (options.apiKey ?? getYouTubeApiKey()).trim();
    if (!apiKey) {
      const validatedAt = new Date().toISOString();
      const unavailable = getUnavailableCredentialError();
      for (const id of toFetch) {
        results.set(id, {
          videoId: id,
          status: "UNVERIFIED",
          failureClass: "TEMPORARY_NETWORK_OR_API_FAILURE",
          iframeVerified: false,
          errorKind: unavailable.kind,
          reason: unavailable.message,
          validatedAt,
          rightsReviewRequired: true,
        });
      }
    } else {
      const batchResolvers = new Map<
        string,
        (res: YouTubeVideoValidationResult) => void
      >();
      const trackInFlight = !options.skipIframeProbe;
      if (trackInFlight) {
        for (const id of toFetch) {
          const promise = new Promise<YouTubeVideoValidationResult>((resolve) => {
            batchResolvers.set(id, resolve);
          });
          inFlightValidations.set(id, promise);
        }
      }

      try {
        const validationWallStart = nowMs();
        const candidatesForIframeProbe: YouTubeVideoValidationResult[] = [];

        for (let offset = 0; offset < toFetch.length; offset += 50) {
          const chunk = toFetch.slice(offset, offset + 50);
          const params = new URLSearchParams({
            part: "snippet,contentDetails,status",
            id: chunk.join(","),
            key: apiKey,
          });

          const metaStart = nowMs();
          let apiResponse: YouTubeApiFetchResult;
          let response: Response;
          try {
            apiResponse = await fetchYouTubeApiWithFailover(
              `${YT_API_BASE}/videos?${params.toString()}`,
              apiKey,
              "videos",
              options.signal,
            );
            response = apiResponse.response;
          } catch (err) {
            pushSample(metricsStore.metadataValidationSamples, nowMs() - metaStart);
            if (options.signal?.aborted) {
              throw err;
            }
            const validatedAt = new Date().toISOString();
            const isServiceError = err instanceof YouTubeServiceError;
            const isTimeout = err instanceof DOMException && err.name === "AbortError";
            const errorKind: YouTubeValidationErrorKind = isServiceError
              ? err.kind
              : isTimeout ? "TIMEOUT" : "NETWORK";
            const reason = isServiceError
              ? err.message
              : isTimeout
                ? "Hết thời gian chờ xác minh Karaoke. Vui lòng thử lại."
                : "Không thể kết nối mạng để xác minh Karaoke. Vui lòng thử lại.";
            for (const id of chunk) {
              const res: YouTubeVideoValidationResult = {
                videoId: id,
                status: "UNVERIFIED",
                failureClass: "TEMPORARY_NETWORK_OR_API_FAILURE",
                iframeVerified: false,
                errorKind,
                reason,
                validatedAt,
                rightsReviewRequired: true,
              };
              metricsStore.validatedTotal += 1;
              metricsStore.failedCount += 1;
              results.set(id, res);
              batchResolvers.get(id)?.(res);
            }
            continue;
          }

          pushSample(metricsStore.metadataValidationSamples, nowMs() - metaStart);

          if (!response.ok) {
            const payload = apiResponse.payload;
            const validatedAt = new Date().toISOString();
            const { kind, message } = classifyApiError(response.status, payload);
            for (const id of chunk) {
              const res: YouTubeVideoValidationResult = {
                videoId: id,
                status: "UNVERIFIED",
                failureClass: "TEMPORARY_NETWORK_OR_API_FAILURE",
                iframeVerified: false,
                errorKind: kind,
                reason: message,
                validatedAt,
                rightsReviewRequired: true,
              };
              metricsStore.validatedTotal += 1;
              metricsStore.failedCount += 1;
              results.set(id, res);
              batchResolvers.get(id)?.(res);
            }
            continue;
          }

          const data = (await response.json()) as { items?: YtVideoItem[] };
          const itemMap = new Map<string, YtVideoItem>();
          for (const item of data.items ?? []) {
            if (item.id) itemMap.set(item.id, item);
          }

          let cacheUpdated = false;
          for (const id of chunk) {
            const evaluated = evaluateYouTubeVideoResource(
              id,
              itemMap.get(id),
              regionCode,
            );
            if (evaluated.status === "VALID_KARAOKE" && !options.skipIframeProbe) {
              candidatesForIframeProbe.push(evaluated);
              continue;
            }
            if (evaluated.status !== "VALID_KARAOKE") {
              metricsStore.validatedTotal += 1;
              metricsStore.failedCount += 1;
            }
            results.set(id, evaluated);
            if (shouldPersistValidationResult(evaluated)) {
              validationCache.set(id, {
                timestamp: Date.now(),
                result: evaluated,
              });
              cacheUpdated = true;
            }
            batchResolvers.get(id)?.(evaluated);
          }
          if (cacheUpdated) {
            persistValidationCache();
          }
        }

        // Mandatory official YouTube IFrame Player API verification for metadata-valid candidates.
        if (candidatesForIframeProbe.length > 0 && !options.skipIframeProbe) {
          const probeStart = nowMs();
          metricsStore.iframeProbeRequests += candidatesForIframeProbe.length;
          const probeResults = await probeYouTubeIframeEmbeddabilityBatch(
            candidatesForIframeProbe.map((c) => c.videoId),
            {
              signal: options.signal,
              timeoutMs: options.probeTimeoutMs,
              concurrency: options.probeConcurrency,
              probeFn: options.iframeProbe,
            },
          );
          pushSample(metricsStore.iframeProbeSamples, nowMs() - probeStart);
          let cacheUpdated = false;
          for (const candidate of candidatesForIframeProbe) {
            const probe = probeResults.get(candidate.videoId) ?? {
              videoId: candidate.videoId,
              playable: false,
              status: "UNVERIFIED" as const,
              failureClass: "UNKNOWN_ELIGIBILITY" as const,
              reason: "Không nhận được kết quả xác minh từ YouTube IFrame Player API.",
            };
            const merged = applyIframeProbeResult(candidate, probe);
            metricsStore.validatedTotal += 1;
            if (merged.status === "VALID_KARAOKE" && merged.iframeVerified === true) {
              metricsStore.validCount += 1;
            } else {
              metricsStore.failedCount += 1;
            }
            results.set(candidate.videoId, merged);
            if (shouldPersistValidationResult(merged)) {
              validationCache.set(candidate.videoId, {
                timestamp: Date.now(),
                result: merged,
              });
              cacheUpdated = true;
            }
            batchResolvers.get(candidate.videoId)?.(merged);
          }
          if (cacheUpdated) {
            persistValidationCache();
          }
        }
        metricsStore.totalValidationWallMs += Math.max(0, nowMs() - validationWallStart);
      } finally {
        if (trackInFlight) {
          for (const id of toFetch) {
            if (!results.has(id)) {
              const fallback: YouTubeVideoValidationResult = {
                videoId: id,
                status: "UNVERIFIED",
                failureClass: "UNKNOWN_ELIGIBILITY",
                iframeVerified: false,
                reason: "Quá trình xác minh Karaoke đã bị huỷ trước khi hoàn tất.",
                validatedAt: new Date().toISOString(),
                rightsReviewRequired: true,
              };
              batchResolvers.get(id)?.(fallback);
            }
            inFlightValidations.delete(id);
          }
        }
      }
    }
  }

  if (pendingWaiters.length > 0) {
    await Promise.all(pendingWaiters);
  }

  return results;
}

export async function validateYouTubeVideo(
  videoId: string,
  options: ValidateYouTubeOptions = {},
): Promise<YouTubeVideoValidationResult> {
  const map = await validateYouTubeVideos([videoId], options);
  return (
    map.get(videoId.trim()) ?? {
      videoId: videoId.trim(),
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      iframeVerified: false,
      reason: "Không thể xác minh video Karaoke lúc này.",
      validatedAt: new Date().toISOString(),
      rightsReviewRequired: true,
    }
  );
}

/**
 * Resolves and strictly validates a direct YouTube URL or 11-char video ID.
 * Never fabricates a VALID_KARAOKE Song object when official validation fails or is unavailable.
 */
export async function resolveDirectYouTubeSong(
  videoId: string,
  signal?: AbortSignal,
  options: Omit<ValidateYouTubeOptions, "signal"> = {},
): Promise<Song> {
  const cleanId = videoId.trim();
  const validation = await validateYouTubeVideo(cleanId, {
    ...options,
    signal,
  });

  const title = validation.title ?? `YouTube (${cleanId})`;
  const author = validation.channelTitle ?? "YouTube Karaoke";
  const thumbnailUrl =
    validation.thumbnailUrl ?? `https://i.ytimg.com/vi/${cleanId}/mqdefault.jpg`;

  return toYouTubeSong(
    cleanId,
    title,
    author,
    validation.durationSeconds ?? 240,
    validation,
    thumbnailUrl,
  );
}

/**
 * Background YouTube Karaoke Search & Strict Validation Pipeline.
 *
 * Workflow:
 * 1. Retrieves candidate video IDs via official YouTube Data API `search.list`.
 * 2. Deduplicates candidate IDs and validates them in a batched `videos.list` call.
 * 3. Verifies official embeddability (`status.embeddable === true`) and availability.
 * 4. Runs strict multi-signal Karaoke content classification (excluding Official Audio,
 *    MV, ordinary Lyrics, Live, Covers, unrelated instrumentals, uncertain videos).
 * 5. Verifies song & artist relevance against the user's query.
 * 6. Confirms actual embedded playback eligibility via the official YouTube IFrame
 *    Player API (`probeYouTubeIframeEmbeddabilityBatch`), rejecting IFrame playback
 *    restrictions (101/150), unavailable videos (100), and unknown eligibility.
 * 7. Returns ONLY `VALID_KARAOKE` + `iframeVerified === true` candidates ranked by
 *    relevance + karaoke confidence.
 *
 * Fails closed: on quota exhaustion, timeout, network error, or missing API key,
 * throws `YouTubeServiceError` and returns zero unverified candidates.
 */
export async function searchYouTubeSongs({
  query,
  expectedArtist,
  karaokeOnly = true,
  maxResults = 25,
  pageToken,
  signal,
  apiKey: apiKeyOverride,
  iframeProbe,
  probeTimeoutMs,
  probeConcurrency,
  onPartialResult,
}: YouTubeSearchOptions): Promise<YouTubeSearchResult> {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return { songs: [] };

  const pipelineStart = nowMs();
  const startCacheHits = metricsStore.cacheHits;
  const startCacheMisses = metricsStore.cacheMisses;
  const startApiTotal =
    metricsStore.searchApiRequests +
    metricsStore.videosApiRequests +
    metricsStore.iframeProbeRequests;

  let firstValidRecordedMs: number | null = null;
  const recordFirstValidIfNeeded = (count: number) => {
    if (count > 0 && firstValidRecordedMs === null) {
      firstValidRecordedMs = Math.round((nowMs() - pipelineStart) * 100) / 100;
      pushSample(metricsStore.searchToFirstValidSamples, firstValidRecordedMs);
    }
  };

  // Direct YouTube URL or 11-char video ID — strictly validated (Data API + IFrame probe) before display.
  const directVideoId = !pageToken ? extractYouTubeVideoId(trimmedQuery) : null;
  if (directVideoId) {
    const valStart = nowMs();
    const validation = await validateYouTubeVideo(directVideoId, {
      apiKey: apiKeyOverride,
      signal,
      iframeProbe,
      probeTimeoutMs,
      probeConcurrency,
    });
    const validationLatencyMs = Math.round((nowMs() - valStart) * 100) / 100;
    if (
      validation.status === "UNVERIFIED" &&
      validation.errorKind &&
      validation.failureClass === "TEMPORARY_NETWORK_OR_API_FAILURE"
    ) {
      throw new YouTubeServiceError(
        validation.errorKind,
        validation.reason ||
          "Dịch vụ xác minh Karaoke hiện tạm thời gián đoạn. Vui lòng thử lại sau.",
      );
    }
    if (validation.status !== "VALID_KARAOKE" || validation.iframeVerified !== true) {
      return {
        songs: [],
        nextPageToken: undefined,
        metrics: {
          searchLatencyMs: 0,
          validationLatencyMs,
          timeToFirstValidMs: null,
          cacheHits: metricsStore.cacheHits - startCacheHits,
          cacheMisses: metricsStore.cacheMisses - startCacheMisses,
          apiRequests:
            metricsStore.searchApiRequests +
            metricsStore.videosApiRequests +
            metricsStore.iframeProbeRequests -
            startApiTotal,
        },
      };
    }
    const song = toYouTubeSong(
      directVideoId,
      validation.title ?? `YouTube (${directVideoId})`,
      validation.channelTitle ?? "YouTube Karaoke",
      validation.durationSeconds ?? 240,
      validation,
      validation.thumbnailUrl,
    );
    if (!isSongEligibleForKaraoke(song)) {
      return { songs: [], nextPageToken: undefined };
    }
    recordFirstValidIfNeeded(1);
    return {
      songs: [song],
      nextPageToken: undefined,
      metrics: {
        searchLatencyMs: 0,
        validationLatencyMs,
        timeToFirstValidMs: firstValidRecordedMs,
        cacheHits: metricsStore.cacheHits - startCacheHits,
        cacheMisses: metricsStore.cacheMisses - startCacheMisses,
        apiRequests:
          metricsStore.searchApiRequests +
          metricsStore.videosApiRequests +
          metricsStore.iframeProbeRequests -
          startApiTotal,
      },
    };
  }

  hydrateSearchCache();

  const lower = trimmedQuery.toLowerCase();
  const alreadyHasKaraokeHint =
    lower.includes("karaoke") ||
    lower.includes("beat") ||
    lower.includes("ktv");
  const effectiveQuery =
    karaokeOnly && !alreadyHasKaraokeHint
      ? `${trimmedQuery} karaoke`
      : trimmedQuery;

  const cacheKey = `${effectiveQuery.toLowerCase()}|${(expectedArtist ?? "").trim().toLowerCase()}|${maxResults}|${pageToken ?? ""}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SEARCH_CACHE_TTL_MS) {
    const eligibleCached = cached.result.songs
      .map((song) => {
        if (!song.youtubeVideoId) return song;
        const latest = getCachedYouTubeValidation(song.youtubeVideoId);
        if (!latest) return song;
        return {
          ...song,
          youtubeValidationStatus: latest.status,
          youtubeValidationState: toYouTubeValidationState(latest),
          youtubeFailureClass: latest.failureClass ?? null,
          youtubeIframeVerified: latest.iframeVerified === true,
          youtubeValidationReason: latest.reason,
          youtubeValidatedAt: latest.validatedAt,
          youtubeNeedsRevalidation: latest.needsRevalidation ?? false,
          youtubeRightsReviewRequired: latest.rightsReviewRequired,
        };
      })
      .filter((song) => isSongEligibleForKaraoke(song));
    metricsStore.cacheHits += Math.max(1, eligibleCached.length);
    recordFirstValidIfNeeded(eligibleCached.length);
    return {
      songs: eligibleCached,
      nextPageToken: cached.result.nextPageToken,
      metrics: {
        searchLatencyMs: 0,
        validationLatencyMs: 0,
        timeToFirstValidMs: firstValidRecordedMs,
        cacheHits: metricsStore.cacheHits - startCacheHits,
        cacheMisses: 0,
        apiRequests: 0,
      },
    };
  }

  const apiKey = (apiKeyOverride ?? getYouTubeApiKey()).trim();
  if (!apiKey) {
    const unavailable = getUnavailableCredentialError();
    throw new YouTubeServiceError(unavailable.kind, unavailable.message);
  }

  const searchParams = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoEmbeddable: "true",
    maxResults: String(Math.min(50, Math.max(10, maxResults))),
    q: effectiveQuery,
    key: apiKey,
  });
  if (pageToken) {
    searchParams.set("pageToken", pageToken);
  }

  const searchApiStart = nowMs();
  let searchRes: Response;
  let searchApiResponse: YouTubeApiFetchResult;
  try {
    searchApiResponse = await fetchYouTubeApiWithFailover(
      `${YT_API_BASE}/search?${searchParams.toString()}`,
      apiKey,
      "search",
      signal,
    );
    searchRes = searchApiResponse.response;
  } catch (err) {
    pushSample(metricsStore.searchApiSamples, nowMs() - searchApiStart);
    if (signal?.aborted) throw err;
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    throw new YouTubeServiceError(
      isTimeout ? "TIMEOUT" : "NETWORK",
      isTimeout
        ? "Hết thời gian chờ kết nối dịch vụ tìm kiếm Karaoke. Vui lòng thử lại."
        : "Không thể kết nối dịch vụ tìm kiếm Karaoke. Vui lòng kiểm tra mạng.",
    );
  }
  const searchLatencyMs = Math.round((nowMs() - searchApiStart) * 100) / 100;
  pushSample(metricsStore.searchApiSamples, searchLatencyMs);

  if (!searchRes.ok) {
    const payload = searchApiResponse.payload;
    const { kind, message } = classifyApiError(searchRes.status, payload);
    throw new YouTubeServiceError(kind, message);
  }

  const searchData = (await searchRes.json()) as {
    items?: YtSearchItem[];
    nextPageToken?: string;
  };
  const items = (searchData.items ?? []).filter((item) => item.id?.videoId);
  if (items.length === 0) {
    return {
      songs: [],
      nextPageToken: undefined,
      metrics: {
        searchLatencyMs,
        validationLatencyMs: 0,
        timeToFirstValidMs: null,
        cacheHits: metricsStore.cacheHits - startCacheHits,
        cacheMisses: metricsStore.cacheMisses - startCacheMisses,
        apiRequests:
          metricsStore.searchApiRequests +
          metricsStore.videosApiRequests +
          metricsStore.iframeProbeRequests -
          startApiTotal,
      },
    };
  }

  // Deduplicate candidate video IDs before batched validation.
  const seenIds = new Set<string>();
  const dedupedItems: YtSearchItem[] = [];
  for (const item of items) {
    const id = item.id?.videoId?.trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    dedupedItems.push(item);
  }
  const videoIds = dedupedItems.map((item) => item.id!.videoId!.trim());

  const validationStart = nowMs();

  // Step 1: Mandatory official YouTube Data API validation pass (videos.list).
  const validations = await validateYouTubeVideos(videoIds, {
    apiKey,
    signal,
    skipIframeProbe: true,
  });

  // Fail closed when validation service itself failed (quota, timeout, network, API error).
  const serviceFailure = videoIds
    .map((id) => validations.get(id))
    .find(
      (v): v is YouTubeVideoValidationResult =>
        Boolean(v && v.status === "UNVERIFIED" && v.errorKind),
    );
  if (serviceFailure?.errorKind === "QUOTA_EXCEEDED") {
    throw new YouTubeServiceError(
      "QUOTA_EXCEEDED",
      serviceFailure.reason ?? "Tất cả khoá API khả dụng đã hết quota.",
    );
  }
  const allUnverifiedDueToService =
    videoIds.length > 0 &&
    videoIds.every((id) => {
      const v = validations.get(id);
      return v && v.status === "UNVERIFIED" && Boolean(v.errorKind);
    });
  if (allUnverifiedDueToService && serviceFailure) {
    throw new YouTubeServiceError(
      serviceFailure.errorKind!,
      serviceFailure.reason ||
        "Dịch vụ xác minh Karaoke hiện tạm thời gián đoạn. Vui lòng thử lại sau.",
    );
  }

  // Step 2: Narrow to metadata-valid Karaoke candidates that match search relevance,
  // and prioritize stronger Karaoke relevance signals BEFORE IFrame probing.
  interface CandidateEntry {
    item: YtSearchItem;
    videoId: string;
    validation: YouTubeVideoValidationResult;
    rankScore: number;
  }
  const relevantCandidates: CandidateEntry[] = [];

  for (const item of dedupedItems) {
    const videoId = item.id!.videoId!.trim();
    const validation = validations.get(videoId);
    if (!validation || validation.status !== "VALID_KARAOKE") {
      continue;
    }

    const relevance = evaluateSearchRelevance(
      trimmedQuery,
      {
        title: validation.title ?? item.snippet?.title,
        description: validation.description ?? item.snippet?.description,
        channelTitle: validation.channelTitle ?? item.snippet?.channelTitle,
        tags: validation.tags,
      },
      expectedArtist,
    );
    if (!relevance.relevant) {
      continue;
    }

    const rankScore =
      relevance.score * 0.65 + (validation.karaokeConfidence ?? 0.75) * 0.35;

    relevantCandidates.push({
      item,
      videoId,
      validation,
      rankScore,
    });
  }

  // Prioritize strongest Karaoke candidates first so parallel probing surfaces top matches earliest.
  relevantCandidates.sort((a, b) => b.rankScore - a.rankScore);

  const buildEligibleSong = (entry: CandidateEntry): Song | null => {
    const { item, videoId, validation } = entry;
    if (validation.status !== "VALID_KARAOKE" || validation.iframeVerified !== true) {
      return null;
    }
    const thumb =
      validation.thumbnailUrl ??
      item.snippet?.thumbnails?.medium?.url ??
      item.snippet?.thumbnails?.high?.url ??
      item.snippet?.thumbnails?.default?.url;
    const song = toYouTubeSong(
      videoId,
      validation.title ?? item.snippet?.title ?? "",
      validation.channelTitle ?? item.snippet?.channelTitle ?? "",
      validation.durationSeconds ?? 240,
      validation,
      thumb,
    );
    return isSongEligibleForKaraoke(song) ? song : null;
  };

  // Track already-verified songs for progressive emission (strictly VALID_KARAOKE only).
  const verifiedById = new Map<string, { song: Song; rankScore: number }>();
  const emitValidatedSnapshot = () => {
    if (signal?.aborted) return;
    const ranked = [...verifiedById.values()]
      .sort((a, b) => b.rankScore - a.rankScore)
      .map((entry) => entry.song);
    if (ranked.length === 0) return;
    recordFirstValidIfNeeded(ranked.length);
    onPartialResult?.({
      songs: ranked,
      nextPageToken: searchData.nextPageToken,
    });
  };

  // Cache-first immediate emission: surface already IFrame-verified candidates without waiting.
  for (const candidate of relevantCandidates) {
    if (candidate.validation.iframeVerified === true) {
      const song = buildEligibleSong(candidate);
      if (song) {
        verifiedById.set(candidate.videoId, { song, rankScore: candidate.rankScore });
      }
    }
  }
  if (verifiedById.size > 0) {
    emitValidatedSnapshot();
  }

  // Step 3: Parallel bounded official YouTube IFrame Player API probe for uncached
  // relevant candidates, streaming each VALID_KARAOKE result as soon as it passes.
  const needsIframeProbe = relevantCandidates.filter(
    (c) => c.validation.iframeVerified !== true,
  );
  if (needsIframeProbe.length > 0) {
    const candidateById = new Map(needsIframeProbe.map((c) => [c.videoId, c]));
    const probeStart = nowMs();
    metricsStore.iframeProbeRequests += needsIframeProbe.length;
    let cacheUpdated = false;

    await probeYouTubeIframeEmbeddabilityBatch(
      needsIframeProbe.map((c) => c.videoId),
      {
        signal,
        timeoutMs: probeTimeoutMs,
        concurrency: probeConcurrency,
        probeFn: iframeProbe,
        onResult: (probe) => {
          const candidate = candidateById.get(probe.videoId);
          if (!candidate) return;
          const merged = applyIframeProbeResult(candidate.validation, probe);
          candidate.validation = merged;
          metricsStore.validatedTotal += 1;
          if (merged.status === "VALID_KARAOKE" && merged.iframeVerified === true) {
            metricsStore.validCount += 1;
          } else {
            metricsStore.failedCount += 1;
          }
          if (shouldPersistValidationResult(merged)) {
            validationCache.set(candidate.videoId, {
              timestamp: Date.now(),
              result: merged,
            });
            cacheUpdated = true;
          }
          const song = buildEligibleSong(candidate);
          if (song) {
            verifiedById.set(candidate.videoId, {
              song,
              rankScore: candidate.rankScore,
            });
            emitValidatedSnapshot();
          }
        },
      },
    );

    const probeDurationMs = nowMs() - probeStart;
    pushSample(metricsStore.iframeProbeSamples, probeDurationMs);
    metricsStore.totalValidationWallMs += probeDurationMs;

    if (cacheUpdated) {
      persistValidationCache();
    }
  }

  const validationLatencyMs = Math.round((nowMs() - validationStart) * 100) / 100;

  // Step 4: Final ranked list containing strictly VALID_KARAOKE + iframeVerified === true songs.
  const eligibleSongs = [...verifiedById.values()]
    .sort((a, b) => b.rankScore - a.rankScore)
    .map((entry) => entry.song);
  recordFirstValidIfNeeded(eligibleSongs.length);

  const result: YouTubeSearchResult = {
    songs: eligibleSongs,
    nextPageToken: searchData.nextPageToken,
    metrics: {
      searchLatencyMs,
      validationLatencyMs,
      timeToFirstValidMs: firstValidRecordedMs,
      cacheHits: metricsStore.cacheHits - startCacheHits,
      cacheMisses: metricsStore.cacheMisses - startCacheMisses,
      apiRequests:
        metricsStore.searchApiRequests +
        metricsStore.videosApiRequests +
        metricsStore.iframeProbeRequests -
        startApiTotal,
    },
  };
  searchCache.set(cacheKey, { timestamp: Date.now(), result });
  persistSearchCache();
  return result;
}

/**
 * Proactively pre-validates frequently requested or previously discovered YouTube Video IDs
 * in the background with bounded low concurrency so future searches hit the cache with
 * zero additional validation latency. Never interrupts active playback or throws to callers.
 */
export async function prevalidateYouTubeVideos(
  videoIds: readonly string[],
  options: Omit<ValidateYouTubeOptions, "forceRefresh" | "skipIframeProbe"> = {},
): Promise<Map<string, YouTubeVideoValidationResult>> {
  hydrateValidationCache();
  const uncachedIds = [...new Set(videoIds.map((id) => id.trim()))].filter(
    (id) =>
      YOUTUBE_ID_RE.test(id) &&
      !inFlightValidations.has(id) &&
      getYouTubeValidationState(id) !== "VALID_KARAOKE" &&
      getYouTubeValidationState(id) !== "INVALID",
  );
  if (uncachedIds.length === 0) {
    return new Map();
  }
  try {
    return await validateYouTubeVideos(uncachedIds, {
      ...options,
      probeConcurrency: options.probeConcurrency ?? 2,
    });
  } catch {
    return new Map();
  }
}

// ---------------------------------------------------------------------------
// Background Search Job Coordinator (Cancellation & Stale-Response Protection)
// ---------------------------------------------------------------------------

export type BackgroundSearchOutcome =
  | { status: "completed"; jobId: number; result: YouTubeSearchResult }
  | { status: "superseded"; jobId: number }
  | { status: "error"; jobId: number; error: unknown };

export interface BackgroundKaraokeSearchController {
  search(options: Omit<YouTubeSearchOptions, "signal">): Promise<BackgroundSearchOutcome>;
  cancel(): void;
  getLatestJobId(): number;
}

/**
 * Service-layer search coordinator that cancels superseded background search jobs
 * and guarantees older responses (including progressive partial results) can never
 * overwrite newer search results.
 */
export function createBackgroundKaraokeSearchController(): BackgroundKaraokeSearchController {
  let latestJobId = 0;
  let activeController: AbortController | null = null;

  return {
    async search(options) {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      latestJobId += 1;
      const jobId = latestJobId;

      const safeOnPartialResult = options.onPartialResult
        ? (partial: YouTubeSearchResult) => {
            if (controller.signal.aborted || jobId !== latestJobId) return;
            options.onPartialResult?.(partial);
          }
        : undefined;

      try {
        const result = await searchYouTubeSongs({
          ...options,
          signal: controller.signal,
          onPartialResult: safeOnPartialResult,
        });
        if (controller.signal.aborted || jobId !== latestJobId) {
          return { status: "superseded", jobId };
        }
        return { status: "completed", jobId, result };
      } catch (error) {
        if (controller.signal.aborted || jobId !== latestJobId) {
          return { status: "superseded", jobId };
        }
        return { status: "error", jobId, error };
      }
    },
    cancel() {
      latestJobId += 1;
      activeController?.abort();
      activeController = null;
    },
    getLatestJobId() {
      return latestJobId;
    },
  };
}
