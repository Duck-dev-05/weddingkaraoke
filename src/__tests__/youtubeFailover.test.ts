import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearYouTubeCaches,
  getGuestServerYouTubeCredentials,
  getYouTubeApiHealthStatus,
  resetYouTubeValidationMetrics,
  searchYouTubeSongs,
  setRuntimeYouTubeApiKey,
  setYouTubeIframeProbeOverride,
  YouTubeServiceError,
} from "../youtube";

type PoolEntry = {
  id: string;
  key: string;
  quotaProjectId?: string;
  enabled?: boolean;
};

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function quotaResponse(): Response {
  return response(403, {
    error: { code: 403, errors: [{ reason: "quotaExceeded" }] },
  });
}

const validVideoId = "failover001";
function successfulSearchResponse(): Response {
  return response(200, {
    items: [{
      id: { videoId: validVideoId },
      snippet: { title: "Cưới Nhau Đi Karaoke Beat Chuẩn Tone Nam" },
    }],
  });
}
function successfulVideosResponse(): Response {
  return response(200, {
    items: [{
      id: validVideoId,
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn | Karaoke Beat Chuẩn Tone Nam",
        description: "Karaoke beat chuẩn không lời tone nam có chữ chạy",
        channelTitle: "Nam Việt Karaoke",
      },
      contentDetails: { duration: "PT4M05S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    }],
  });
}

function configurePool(entries: PoolEntry[]): void {
  vi.stubEnv("VITE_YOUTUBE_API_KEY", "");
  vi.stubEnv("VITE_YOUTUBE_API_KEY_PROJECT_ID", "");
  vi.stubEnv("VITE_YOUTUBE_API_KEY_POOL", JSON.stringify(entries));
}

function fakeKey(url: string): string {
  return new URL(url).searchParams.get("key") ?? "";
}

beforeEach(() => {
  setRuntimeYouTubeApiKey("");
  clearYouTubeCaches();
  resetYouTubeValidationMetrics();
  setYouTubeIframeProbeOverride(async (videoId) => ({
    videoId,
    playable: true,
    status: "PLAYABLE",
    failureClass: null,
    reason: null,
  }));
  vi.stubEnv("VITE_YOUTUBE_API_KEY", "");
  vi.stubEnv("VITE_YOUTUBE_API_KEY_PROJECT_ID", "");
  vi.stubEnv("VITE_YOUTUBE_API_KEY_POOL", "");
});

afterEach(() => {
  setYouTubeIframeProbeOverride(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("YouTube API key quota failover", () => {
  it("retries search.list with a different quota project and completes the normal search pipeline", async () => {
    configurePool([
      { id: "search-primary", key: "fake-primary", quotaProjectId: "project-a" },
      { id: "search-backup", key: "fake-backup", quotaProjectId: "project-b" },
    ]);
    const attempts: Array<{ endpoint: string; key: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      const endpoint = url.includes("/search?") ? "search" : "videos";
      const key = fakeKey(url);
      attempts.push({ endpoint, key });
      if (endpoint === "search" && key === "fake-primary") return quotaResponse();
      return endpoint === "search" ? successfulSearchResponse() : successfulVideosResponse();
    });

    const result = await searchYouTubeSongs({ query: "Cưới Nhau Đi" });
    expect(result.songs.map((song) => song.youtubeVideoId)).toEqual([validVideoId]);
    expect(attempts).toEqual([
      { endpoint: "search", key: "fake-primary" },
      { endpoint: "search", key: "fake-backup" },
      { endpoint: "videos", key: "fake-backup" },
    ]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      state: "ready",
      failoverState: "active",
      activeKeyId: "Additional API Key 2",
      quotaExhaustedKeyCount: 1,
    });
    expect(JSON.stringify(getYouTubeApiHealthStatus())).not.toContain("fake-");
  });

  it("retries videos.list after quota and keeps that failure visible to the outer search", async () => {
    configurePool([
      { id: "videos-primary", key: "fake-video-primary", quotaProjectId: "video-project-a" },
      { id: "videos-backup", key: "fake-video-backup", quotaProjectId: "video-project-b" },
    ]);
    const attempts: Array<{ endpoint: string; key: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      const endpoint = url.includes("/search?") ? "search" : "videos";
      const key = fakeKey(url);
      attempts.push({ endpoint, key });
      if (endpoint === "search") return successfulSearchResponse();
      if (key === "fake-video-primary") return quotaResponse();
      return successfulVideosResponse();
    });

    const result = await searchYouTubeSongs({ query: "Cưới Nhau Đi" });
    expect(result.songs).toHaveLength(1);
    expect(attempts).toEqual([
      { endpoint: "search", key: "fake-video-primary" },
      { endpoint: "videos", key: "fake-video-primary" },
      { endpoint: "videos", key: "fake-video-backup" },
    ]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      failoverState: "active",
      activeKeyId: "Additional API Key 2",
      quotaExhaustedKeyCount: 1,
    });
  });

  it("does not fail over to another credential in the same quota project", async () => {
    configurePool([
      { id: "same-primary", key: "fake-same-a", quotaProjectId: "shared-project" },
      { id: "same-other", key: "fake-same-b", quotaProjectId: "shared-project" },
    ]);
    const attempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      attempts.push(fakeKey(String(input)));
      return quotaResponse();
    });

    await expect(searchYouTubeSongs({ query: "test quota" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(attempts).toEqual(["fake-same-a"]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      state: "quota_exceeded",
      allEligibleCredentialsUnavailable: true,
      quotaExhaustedKeyCount: 2,
    });
  });

  it("propagates quota failure when every eligible project is exhausted by videos.list", async () => {
    configurePool([
      { id: "exhaust-primary", key: "fake-exhaust-a", quotaProjectId: "exhaust-project-a" },
      { id: "exhaust-backup", key: "fake-exhaust-b", quotaProjectId: "exhaust-project-b" },
    ]);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/search?")) return successfulSearchResponse();
      return quotaResponse();
    });

    await expect(searchYouTubeSongs({ query: "Cưới Nhau Đi" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      state: "quota_exceeded",
      failoverState: "unavailable",
      allEligibleCredentialsUnavailable: true,
      quotaExhaustedKeyCount: 2,
    });
  });

  it("does not switch credentials for invalid-key, network, or cancelled requests", async () => {
    configurePool([
      { id: "invalid-primary", key: "fake-invalid-a", quotaProjectId: "invalid-project-a" },
      { id: "invalid-backup", key: "fake-invalid-b", quotaProjectId: "invalid-project-b" },
    ]);
    const invalidAttempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      invalidAttempts.push(fakeKey(String(input)));
      return response(400, { error: { code: 400, errors: [{ reason: "keyInvalid" }] } });
    });
    await expect(searchYouTubeSongs({ query: "invalid key" })).rejects.toMatchObject({
      kind: "API_ERROR",
    });
    expect(invalidAttempts).toEqual(["fake-invalid-a"]);
    expect(getYouTubeApiHealthStatus().invalidKeyCount).toBe(1);

    setRuntimeYouTubeApiKey("");
    configurePool([
      { id: "network-primary", key: "fake-network-a", quotaProjectId: "network-project-a" },
      { id: "network-backup", key: "fake-network-b", quotaProjectId: "network-project-b" },
    ]);
    const networkAttempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      networkAttempts.push(fakeKey(String(input)));
      throw new TypeError("offline");
    });
    await expect(searchYouTubeSongs({ query: "network error" })).rejects.toMatchObject({
      kind: "NETWORK",
    });
    expect(networkAttempts).toEqual(["fake-network-a"]);
    expect(getYouTubeApiHealthStatus().errorKeyCount).toBe(1);

    setRuntimeYouTubeApiKey("");
    configurePool([
      { id: "cancel-primary", key: "fake-cancel-a", quotaProjectId: "cancel-project-a" },
      { id: "cancel-backup", key: "fake-cancel-b", quotaProjectId: "cancel-project-b" },
    ]);
    const cancelAttempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      cancelAttempts.push(fakeKey(String(input)));
      return quotaResponse();
    });
    const controller = new AbortController();
    controller.abort();
    await expect(searchYouTubeSongs({ query: "cancelled", signal: controller.signal })).rejects.toBeDefined();
    expect(cancelAttempts).toEqual([]);
  });

  it("handles concurrent quota responses without crossing back into an exhausted project", async () => {
    configurePool([
      { id: "concurrent-primary", key: "fake-concurrent-a", quotaProjectId: "concurrent-project-a" },
      { id: "concurrent-backup", key: "fake-concurrent-b", quotaProjectId: "concurrent-project-b" },
    ]);
    const attempts: Array<{ key: string; query: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      const parsed = new URL(url);
      const key = parsed.searchParams.get("key") ?? "";
      attempts.push({ key, query: parsed.searchParams.get("q") ?? "" });
      if (key === "fake-concurrent-a") return quotaResponse();
      return response(200, { items: [] });
    });

    const [first, second] = await Promise.all([
      searchYouTubeSongs({ query: "first concurrent" }),
      searchYouTubeSongs({ query: "second concurrent" }),
    ]);
    expect(first.songs).toEqual([]);
    expect(second.songs).toEqual([]);
    expect(attempts).toHaveLength(4);
    expect(attempts.filter((attempt) => attempt.key === "fake-concurrent-b")).toHaveLength(2);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      failoverState: "active",
      activeKeyId: "Additional API Key 2",
      quotaExhaustedKeyCount: 1,
    });
  });

  it("caps an operation at eight attempted credentials and resumes on the next request", async () => {
    configurePool(Array.from({ length: 9 }, (_, index) => ({
      id: `bounded-${index + 1}`,
      key: `fake-bounded-${index + 1}`,
      quotaProjectId: `bounded-project-${index + 1}`,
    })));
    const attempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      attempts.push(fakeKey(String(input)));
      return quotaResponse();
    });

    await expect(searchYouTubeSongs({ query: "bounded failover" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(attempts).toHaveLength(8);
    expect(getYouTubeApiHealthStatus().activeKeyId).toBe("Additional API Key 9");

    await expect(searchYouTubeSongs({ query: "bounded failover next request" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(attempts).toHaveLength(9);
    expect(attempts[8]).toBe("fake-bounded-9");
  });

  it("makes persisted quota state eligible again only after the Pacific daily reset", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T20:00:00.000Z")); // 12:00 noon Pacific
    configurePool([
      { id: "daily-reset", key: "fake-daily-reset", quotaProjectId: "daily-project" },
    ]);
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    vi.stubGlobal("fetch", async () => quotaResponse());
    await expect(searchYouTubeSongs({ query: "daily quota reset" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(getYouTubeApiHealthStatus().quotaExhaustedKeyCount).toBe(1);

    vi.setSystemTime(new Date("2025-01-02T07:59:59.999Z"));
    expect(getYouTubeApiHealthStatus().quotaExhaustedKeyCount).toBe(1);
    vi.setSystemTime(new Date("2025-01-02T08:00:00.000Z")); // Midnight Pacific
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      activeKeyId: "Additional API Key 1",
      quotaExhaustedKeyCount: 0,
      failoverState: "degraded",
    });
  });

  it("requires explicit project identity for runtime-key failover", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    configurePool([
      { id: "runtime-backup", key: "fake-runtime-backup", quotaProjectId: "runtime-project-b" },
    ]);
    setRuntimeYouTubeApiKey("fake-runtime-unmapped");
    const unknownProjectAttempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      unknownProjectAttempts.push(fakeKey(String(input)));
      return quotaResponse();
    });
    await expect(searchYouTubeSongs({ query: "runtime project unknown" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    expect(unknownProjectAttempts).toEqual(["fake-runtime-unmapped"]);

    setRuntimeYouTubeApiKey("fake-runtime-mapped", "runtime-project-a");
    const mappedAttempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const key = fakeKey(String(input));
      mappedAttempts.push(key);
      return key === "fake-runtime-mapped" ? quotaResponse() : response(200, { items: [] });
    });
    const result = await searchYouTubeSongs({ query: "runtime project known" });
    expect(result.songs).toEqual([]);
    expect(mappedAttempts).toEqual(["fake-runtime-mapped", "fake-runtime-backup"]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      source: "env",
      activeKeyId: "Additional API Key 1",
      failoverState: "active",
    });
  });

  it("persists quota state using credential labels only, never API key values", async () => {
    configurePool([
      { id: "persist-primary", key: "fake-persist-secret", quotaProjectId: "persist-project" },
    ]);
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    vi.stubGlobal("fetch", async () => quotaResponse());

    await expect(searchYouTubeSongs({ query: "persist test" })).rejects.toMatchObject({
      kind: "QUOTA_EXCEEDED",
    });
    const persistedState = storage.get("vikara.ytApiKeyStates.v1") ?? "";
    expect(persistedState).toContain("pool:persist-project:1");
    expect(persistedState).not.toContain("fake-persist-secret");
    expect(persistedState).toContain("QUOTA_EXHAUSTED");
  });

  it("preserves legacy single-key configuration and returns quota exhaustion without a standby", async () => {
    vi.stubEnv("VITE_YOUTUBE_API_KEY", "fake-legacy-single");
    vi.stubEnv("VITE_YOUTUBE_API_KEY_POOL", "");
    const attempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      attempts.push(fakeKey(String(input)));
      return quotaResponse();
    });

    const error = await searchYouTubeSongs({ query: "legacy key" }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(YouTubeServiceError);
    expect(error).toMatchObject({ kind: "QUOTA_EXCEEDED" });
    expect(attempts).toEqual(["fake-legacy-single"]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      source: "env",
      configuredKeyCount: 1,
      state: "quota_exceeded",
      allEligibleCredentialsUnavailable: true,
    });
  });

  it("exports the configured ordered credential strategy for the QR guest server", () => {
    configurePool([
      { id: "additional-1", key: "fake-pool-1", quotaProjectId: "pool-project-1" },
      { id: "additional-2", key: "fake-pool-2", quotaProjectId: "pool-project-2" },
    ]);
    vi.stubEnv("VITE_YOUTUBE_API_KEY", "fake-default-env");
    vi.stubEnv("VITE_YOUTUBE_API_KEY_PROJECT_ID", "default-project");
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    setRuntimeYouTubeApiKey("fake-runtime-override");

    const credentials = getGuestServerYouTubeCredentials();
    expect(credentials.map((entry) => entry.key)).toEqual([
      "fake-runtime-override",
      "fake-default-env",
      "fake-pool-1",
      "fake-pool-2",
    ]);
    expect(credentials[0]).toMatchObject({
      id: "runtime-override",
      quotaProjectId: null,
      disabled: false,
    });
    expect(credentials[2]).toMatchObject({
      quotaProjectId: "pool-project-1",
      disabled: false,
    });
  });

  it("keeps the existing default key primary and visits eligible standbys in configured order", async () => {
    configurePool([
      { id: "additional-1", key: "fake-additional-1", quotaProjectId: "default-project" },
      { id: "additional-2", key: "fake-additional-2", quotaProjectId: "additional-project-2" },
      { id: "additional-3", key: "fake-additional-3", quotaProjectId: "additional-project-3" },
    ]);
    vi.stubEnv("VITE_YOUTUBE_API_KEY", "fake-existing-default");
    vi.stubEnv("VITE_YOUTUBE_API_KEY_PROJECT_ID", "default-project");
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      activeKeyId: "Default API Key",
      configuredKeyCount: 4,
      keyStates: [
        { id: "Default API Key", state: "ACTIVE" },
        { id: "Additional API Key 1", state: "STANDBY" },
        { id: "Additional API Key 2", state: "STANDBY" },
        { id: "Additional API Key 3", state: "STANDBY" },
      ],
    });
    const attempts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const key = fakeKey(String(input));
      attempts.push(key);
      if (key === "fake-existing-default" || key === "fake-additional-2") return quotaResponse();
      return response(200, { items: [] });
    });

    const result = await searchYouTubeSongs({ query: "default key priority" });
    expect(result.songs).toEqual([]);
    expect(attempts).toEqual([
      "fake-existing-default",
      "fake-additional-2",
      "fake-additional-3",
    ]);
    expect(getYouTubeApiHealthStatus()).toMatchObject({
      source: "env",
      activeKeyId: "Additional API Key 3",
      configuredKeyCount: 4,
      quotaExhaustedKeyCount: 3,
      failoverState: "active",
    });
    expect(import.meta.env.VITE_YOUTUBE_API_KEY).toBe("fake-existing-default");
  });
});
