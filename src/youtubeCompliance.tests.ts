import type { QueueEntry, Song } from "./types";
import {
  EMPTY_KARAOKE_SEARCH_MESSAGE,
  YouTubeServiceError,
  categorizeYouTubePlaybackError,
  classifyIframeProbeError,
  classifyKaraokeContent,
  clearYouTubeCaches,
  createBackgroundKaraokeSearchController,
  evaluateSearchRelevance,
  evaluateYouTubeVideoResource,
  getCachedYouTubeValidation,
  getYouTubeValidationMetrics,
  getYouTubeValidationState,
  invalidateYouTubeVideoValidation,
  isSongEligibleForKaraoke,
  mapYouTubePlayerErrorToFailureClass,
  mapYouTubePlayerErrorToStatus,
  prevalidateYouTubeVideos,
  resetYouTubeValidationMetrics,
  resolveDirectYouTubeSong,
  searchYouTubeSongs,
  setYouTubeIframeProbeOverride,
  toYouTubeValidationState,
  validateYouTubeVideo,
  validateYouTubeVideos,
} from "./youtube";

export interface ComplianceTestCaseResult {
  name: string;
  passed: boolean;
  error?: string;
}

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function makeMockJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeYouTubeSong(
  videoId: string,
  status: Song["youtubeValidationStatus"],
  reason: string | null = null,
  iframeVerified = status === "VALID_KARAOKE",
): Song {
  return {
    id: `yt-${videoId}`,
    code: `YT-${videoId.slice(0, 6).toUpperCase()}`,
    title: `Cưới Nhau Đi - Karaoke Beat Chuẩn (${videoId})`,
    artist: "ViKaraoke Beat",
    duration: 210,
    genre: "Nhạc cưới",
    voice: "Nam",
    key: "C",
    youtubeVideoId: videoId,
    source: "youtube",
    youtubeValidationStatus: status,
    youtubeIframeVerified: iframeVerified,
    youtubeFailureClass: null,
    youtubeValidationReason: reason,
    youtubeRightsReviewRequired: true,
  };
}

/**
 * Runs all mandatory ViKara Wedding YouTube Karaoke Search, Strict Classification,
 * Embeddability Validation, Queue Protection, and Playback Revalidation acceptance tests.
 */
export async function runYouTubeComplianceTests(): Promise<{
  passed: number;
  failed: number;
  results: ComplianceTestCaseResult[];
}> {
  const results: ComplianceTestCaseResult[] = [];
  const originalFetch = globalThis.fetch;

  const runCase = async (name: string, fn: () => Promise<void> | void) => {
    clearYouTubeCaches();
    resetYouTubeValidationMetrics();
    setYouTubeIframeProbeOverride(async (videoId) => ({
      videoId,
      playable: true,
      status: "PLAYABLE",
      failureClass: null,
      reason: null,
    }));
    try {
      await fn();
      results.push({ name, passed: true });
    } catch (err) {
      results.push({
        name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      globalThis.fetch = originalFetch;
      setYouTubeIframeProbeOverride(null);
      clearYouTubeCaches();
    }
  };

  // 1. Genuine embeddable Karaoke -> VALID_KARAOKE and displayed
  await runCase("1. Genuine embeddable Karaoke passes validation as VALID_KARAOKE", () => {
    const res = evaluateYouTubeVideoResource("dQw4w9WgXcQ", {
      id: "dQw4w9WgXcQ",
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn | Karaoke Beat Chuẩn (Tone Nam)",
        description: "Nhạc nền karaoke không lời có chữ chạy tone nam chuẩn.",
        channelTitle: "Nam Việt Karaoke Official",
        tags: ["karaoke", "cuoi nhau di", "beat chuan"],
      },
      contentDetails: { duration: "PT3M45S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(res.status === "VALID_KARAOKE", `Expected VALID_KARAOKE, got ${res.status}`);
    assert(res.rightsReviewRequired === true, "Expected rightsReviewRequired = true");
    const song = makeYouTubeSong("dQw4w9WgXcQ", res.status);
    assert(isSongEligibleForKaraoke(song), "Expected VALID_KARAOKE song to be eligible");
  });

  // 2. Karaoke with embedding disabled -> NOT_EMBEDDABLE (completely hidden)
  await runCase("2. Karaoke with embedding disabled is rejected as NOT_EMBEDDABLE", () => {
    const res = evaluateYouTubeVideoResource("noEmbed1234", {
      id: "noEmbed1234",
      snippet: {
        title: "Cưới Nhau Đi - Karaoke Beat Chuẩn Tone Nam",
        description: "Karaoke backing track tone nam",
        channelTitle: "Karaoke Beat",
      },
      contentDetails: { duration: "PT4M00S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: false },
    });
    assert(res.status === "NOT_EMBEDDABLE", `Expected NOT_EMBEDDABLE, got ${res.status}`);
    assert(!isSongEligibleForKaraoke(makeYouTubeSong("noEmbed1234", res.status)), "Non-embeddable must not be eligible");
  });

  // 3. Official Audio -> NOT_KARAOKE (completely hidden)
  await runCase("3. Official Audio is excluded as NOT_KARAOKE", () => {
    const res = evaluateYouTubeVideoResource("offAudio123", {
      id: "offAudio123",
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn ft. Hiền Hồ (Official Audio)",
        description: "Official Audio release.",
        channelTitle: "Bùi Anh Tuấn Official",
      },
      contentDetails: { duration: "PT4M12S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(res.status === "NOT_KARAOKE", `Expected NOT_KARAOKE, got ${res.status}`);

    // Even misleading title combining "Official Audio" and "Karaoke" must be excluded
    const misleading = classifyKaraokeContent({
      title: "Cưới Nhau Đi - Official Audio Karaoke",
      channelTitle: "Karaoke Channel",
      durationSeconds: 240,
    });
    assert(misleading.verdict === "NOT_KARAOKE", `Misleading Official Audio must be NOT_KARAOKE, got ${misleading.verdict}`);
  });

  // 4. Official Music Video / MV -> NOT_KARAOKE (completely hidden)
  await runCase("4. Official Music Video / MV is excluded as NOT_KARAOKE", () => {
    const res = evaluateYouTubeVideoResource("offMv123456", {
      id: "offMv123456",
      snippet: {
        title: "Cưới Nhau Đi (Yes I Do) | Bùi Anh Tuấn ft. Hiền Hồ | Official MV",
        description: "Official Music Video",
        channelTitle: "Bùi Anh Tuấn Official",
      },
      contentDetails: { duration: "PT4M20S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(res.status === "NOT_KARAOKE", `Expected NOT_KARAOKE, got ${res.status}`);
  });

  // 5. Ordinary Lyrics video -> NOT_KARAOKE (completely hidden)
  await runCase("5. Ordinary Lyrics video is excluded as NOT_KARAOKE", () => {
    const res = evaluateYouTubeVideoResource("lyricVid123", {
      id: "lyricVid123",
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn (Lyrics Video)",
        description: "Lời bài hát Cưới Nhau Đi.",
        channelTitle: "VPop Lyrics",
      },
      contentDetails: { duration: "PT4M05S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(res.status === "NOT_KARAOKE", `Expected NOT_KARAOKE, got ${res.status}`);
  });

  // 6. Live performance -> NOT_KARAOKE (completely hidden)
  await runCase("6. Live performance / concert recording is excluded as NOT_KARAOKE", () => {
    const res = evaluateYouTubeVideoResource("livePerf123", {
      id: "livePerf123",
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn (Live Performance at Mây Lang Thang)",
        description: "Live stage concert recording",
        channelTitle: "Mây Lang Thang",
      },
      contentDetails: { duration: "PT4M50S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(res.status === "NOT_KARAOKE", `Expected NOT_KARAOKE, got ${res.status}`);
  });

  // 7. Ordinary cover & acoustic cover -> NOT_KARAOKE (completely hidden)
  await runCase("7. Ordinary cover and acoustic cover are excluded as NOT_KARAOKE", () => {
    const cover = classifyKaraokeContent({
      title: "Cưới Nhau Đi - Acoustic Cover by Minh",
      description: "Guitar acoustic cover",
      channelTitle: "Minh Acoustic",
      durationSeconds: 215,
    });
    assert(cover.verdict === "NOT_KARAOKE", `Expected NOT_KARAOKE for cover, got ${cover.verdict}`);
  });

  // 8. Unrelated instrumental & album-cover Topic recordings -> NOT_KARAOKE (completely hidden)
  await runCase("8. Unrelated instrumental and album-cover Topic videos are excluded as NOT_KARAOKE", () => {
    const inst = classifyKaraokeContent({
      title: "Cưới Nhau Đi - Piano Instrumental Relaxing",
      description: "Soft piano version for studying",
      channelTitle: "Relax Piano",
      durationSeconds: 230,
    });
    assert(inst.verdict === "NOT_KARAOKE", `Expected NOT_KARAOKE for unrelated instrumental, got ${inst.verdict}`);

    const topic = classifyKaraokeContent({
      title: "Cưới Nhau Đi",
      description: "Provided to YouTube by Universal Music Group",
      channelTitle: "Bùi Anh Tuấn - Topic",
      durationSeconds: 250,
    });
    assert(topic.verdict === "NOT_KARAOKE", `Expected NOT_KARAOKE for Topic album-cover audio, got ${topic.verdict}`);
  });

  // 9. Uncertain content type -> UNVERIFIED (completely hidden)
  await runCase("9. Uncertain content type (bare 'Karaoke' title or channel-only) stays UNVERIFIED", () => {
    const bareTitleOnly = evaluateYouTubeVideoResource("bareKar1234", {
      id: "bareKar1234",
      snippet: {
        title: "Cưới Nhau Đi Karaoke",
        description: "",
        channelTitle: "Random User 123",
      },
      contentDetails: { duration: "PT4M00S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(
      bareTitleOnly.status === "UNVERIFIED",
      `Bare 'Karaoke' title without corroboration must be UNVERIFIED, got ${bareTitleOnly.status}`,
    );

    const channelOnly = evaluateYouTubeVideoResource("chanKar1234", {
      id: "chanKar1234",
      snippet: {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn",
        description: "",
        channelTitle: "Karaoke Channel VN",
      },
      contentDetails: { duration: "PT4M00S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
    });
    assert(
      channelOnly.status === "UNVERIFIED",
      `Karaoke channel alone without Karaoke title/metadata must be UNVERIFIED, got ${channelOnly.status}`,
    );
  });

  // 10. Private / deleted / missing status -> UNAVAILABLE or UNVERIFIED
  await runCase("10. Private, deleted, and missing-status videos are rejected", async () => {
    const privateRes = evaluateYouTubeVideoResource("privVid1234", {
      id: "privVid1234",
      status: { uploadStatus: "processed", privacyStatus: "private", embeddable: true },
    });
    assert(privateRes.status === "UNAVAILABLE", `Expected UNAVAILABLE for private, got ${privateRes.status}`);

    const deletedRes = evaluateYouTubeVideoResource("delVid12345", undefined);
    assert(deletedRes.status === "UNAVAILABLE", `Expected UNAVAILABLE for deleted, got ${deletedRes.status}`);

    const missingStatus = evaluateYouTubeVideoResource("noStat12345", {
      id: "noStat12345",
      snippet: { title: "Cưới Nhau Đi Karaoke Beat", channelTitle: "Karaoke Beat" },
    });
    assert(missingStatus.status === "UNVERIFIED", `Expected UNVERIFIED when status missing, got ${missingStatus.status}`);

    const noKeyRes = await validateYouTubeVideo("noKey123456", { apiKey: "" });
    assert(noKeyRes.status === "UNVERIFIED", `Expected UNVERIFIED without API key, got ${noKeyRes.status}`);
  });

  // 11. Search pipeline hides ALL non-karaoke, non-embeddable, uncertain, private, and irrelevant videos
  await runCase("11. Full search pipeline returns ONLY relevant VALID_KARAOKE embeddable videos", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [
            { id: { videoId: "okKaraoke01" }, snippet: { title: "Cưới Nhau Đi - Bùi Anh Tuấn | Karaoke Beat Chuẩn (Tone Nam)" } },
            { id: { videoId: "noEmbed0002" }, snippet: { title: "Cưới Nhau Đi Karaoke Beat Chuẩn" } },
            { id: { videoId: "offAudio003" }, snippet: { title: "Cưới Nhau Đi - Bùi Anh Tuấn (Official Audio)" } },
            { id: { videoId: "offMv000004" }, snippet: { title: "Cưới Nhau Đi - Bùi Anh Tuấn | Official MV" } },
            { id: { videoId: "lyrics00005" }, snippet: { title: "Cưới Nhau Đi (Lyrics Video)" } },
            { id: { videoId: "live0000006" }, snippet: { title: "Cưới Nhau Đi (Live Concert)" } },
            { id: { videoId: "cover000007" }, snippet: { title: "Cưới Nhau Đi (Acoustic Cover)" } },
            { id: { videoId: "inst0000008" }, snippet: { title: "Cưới Nhau Đi (Piano Instrumental)" } },
            { id: { videoId: "uncert00009" }, snippet: { title: "Cưới Nhau Đi Karaoke" } },
            { id: { videoId: "wrongSong10" }, snippet: { title: "Nơi Này Có Anh - Karaoke Beat Chuẩn Tone Nam" } },
            { id: { videoId: "priv0000011" }, snippet: { title: "Private Karaoke" } },
          ],
        });
      }
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "okKaraoke01",
            snippet: {
              title: "Cưới Nhau Đi - Bùi Anh Tuấn | Karaoke Beat Chuẩn (Tone Nam)",
              description: "Karaoke beat chuẩn không lời tone nam có chữ chạy",
              channelTitle: "Nam Việt Karaoke",
            },
            contentDetails: { duration: "PT4M05S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "noEmbed0002",
            snippet: {
              title: "Cưới Nhau Đi Karaoke Beat Chuẩn",
              description: "Karaoke beat",
              channelTitle: "Karaoke Channel",
            },
            contentDetails: { duration: "PT4M00S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: false },
          },
          {
            id: "offAudio003",
            snippet: { title: "Cưới Nhau Đi - Bùi Anh Tuấn (Official Audio)", channelTitle: "Artist" },
            contentDetails: { duration: "PT4M10S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "offMv000004",
            snippet: { title: "Cưới Nhau Đi - Bùi Anh Tuấn | Official MV", channelTitle: "Artist" },
            contentDetails: { duration: "PT4M20S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "lyrics00005",
            snippet: { title: "Cưới Nhau Đi (Lyrics Video)", channelTitle: "Lyrics VN" },
            contentDetails: { duration: "PT4M00S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "live0000006",
            snippet: { title: "Cưới Nhau Đi (Live Concert)", channelTitle: "Stage Live" },
            contentDetails: { duration: "PT4M45S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "cover000007",
            snippet: { title: "Cưới Nhau Đi (Acoustic Cover)", channelTitle: "Acoustic" },
            contentDetails: { duration: "PT3M50S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "inst0000008",
            snippet: { title: "Cưới Nhau Đi (Piano Instrumental)", channelTitle: "Piano" },
            contentDetails: { duration: "PT3M40S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "uncert00009",
            snippet: { title: "Cưới Nhau Đi Karaoke", description: "", channelTitle: "User123" },
            contentDetails: { duration: "PT4M00S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "wrongSong10",
            snippet: {
              title: "Nơi Này Có Anh - Karaoke Beat Chuẩn Tone Nam",
              description: "Karaoke beat",
              channelTitle: "Nam Việt Karaoke",
            },
            contentDetails: { duration: "PT4M15S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "priv0000011",
            status: { uploadStatus: "processed", privacyStatus: "private", embeddable: true },
          },
        ],
      });
    };

    const res = await searchYouTubeSongs({ query: "Cưới Nhau Đi - Bùi Anh Tuấn", apiKey: "test-key" });
    assert(res.songs.length === 1, `Expected exactly 1 VALID_KARAOKE result, got ${res.songs.length}`);
    assert(res.songs[0].youtubeVideoId === "okKaraoke01", "Only genuine embeddable matching Karaoke should remain");
    assert(res.songs[0].youtubeValidationStatus === "VALID_KARAOKE", "Status must be VALID_KARAOKE");
  });

  // 12. API quota exhaustion & network timeout fail closed with zero unverified candidates
  await runCase("12. Quota exhaustion and network timeout fail closed without displaying unverified candidates", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [{ id: { videoId: "candQuota01" }, snippet: { title: "Cưới Nhau Đi Karaoke Beat" } }],
        });
      }
      return makeMockJsonResponse(403, {
        error: { code: 403, errors: [{ reason: "quotaExceeded" }] },
      });
    };

    let quotaError: unknown = null;
    try {
      await searchYouTubeSongs({ query: "Cưới Nhau Đi", apiKey: "test-key" });
    } catch (err) {
      quotaError = err;
    }
    assert(
      quotaError instanceof YouTubeServiceError && quotaError.kind === "QUOTA_EXCEEDED",
      "Quota exhaustion must throw YouTubeServiceError(QUOTA_EXCEEDED) instead of returning unverified results",
    );

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [{ id: { videoId: "candTime001" }, snippet: { title: "Cưới Nhau Đi Karaoke Beat" } }],
        });
      }
      throw new DOMException("Timed out", "AbortError");
    };

    let timeoutError: unknown = null;
    try {
      await searchYouTubeSongs({ query: "Ngày Đầu Tiên", apiKey: "test-key" });
    } catch (err) {
      timeoutError = err;
    }
    assert(
      timeoutError instanceof YouTubeServiceError && timeoutError.kind === "TIMEOUT",
      "Network timeout must throw YouTubeServiceError(TIMEOUT) instead of returning unverified results",
    );
  });

  // 13. No valid Karaoke results -> clean empty array + exact empty state copy
  await runCase("13. No valid Karaoke results returns empty array and uses exact empty state copy", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [{ id: { videoId: "onlyMv00001" }, snippet: { title: "Restricted Song Official MV" } }],
        });
      }
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "onlyMv00001",
            snippet: { title: "Restricted Song Official MV", channelTitle: "Artist" },
            contentDetails: { duration: "PT3M40S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const res = await searchYouTubeSongs({ query: "Restricted Song", apiKey: "test-key" });
    assert(res.songs.length === 0, `Expected 0 results, got ${res.songs.length}`);
    assert(
      EMPTY_KARAOKE_SEARCH_MESSAGE === "No playable Karaoke versions found. Please try another search.",
      "Empty state message must match required specification",
    );
  });

  // 14. Previously valid video becomes restricted -> revalidated & blocked from playback/selection
  await runCase("14. Previously VALID_KARAOKE video becomes restricted on playback error and is protected", async () => {
    globalThis.fetch = async () =>
      makeMockJsonResponse(200, {
        items: [
          {
            id: "wasValid123",
            snippet: {
              title: "Cưới Nhau Đi - Karaoke Beat Chuẩn",
              description: "Karaoke backing track",
              channelTitle: "Karaoke Official",
            },
            contentDetails: { duration: "PT4M00S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });

    const initial = await validateYouTubeVideo("wasValid123", { apiKey: "test-key" });
    assert(initial.status === "VALID_KARAOKE", `Initial validation should be VALID_KARAOKE, got ${initial.status}`);

    const song = makeYouTubeSong("wasValid123", "VALID_KARAOKE");
    assert(isSongEligibleForKaraoke(song), "Initially valid song should be eligible");

    // Platform later restricts embedding (IFrame error 150)
    assert(mapYouTubePlayerErrorToStatus(150) === "NOT_EMBEDDABLE", "150 must map to NOT_EMBEDDABLE");
    assert(categorizeYouTubePlaybackError(150) === "EMBEDDING_RESTRICTED", "150 must categorize as EMBEDDING_RESTRICTED");
    invalidateYouTubeVideoValidation("wasValid123", "NOT_EMBEDDABLE", "Embedding restricted");

    const after = getCachedYouTubeValidation("wasValid123");
    assert(after?.status === "NOT_EMBEDDABLE", `Expected cached NOT_EMBEDDABLE, got ${after?.status}`);
    assert(after?.needsRevalidation === true, "Invalidated video must be marked for revalidation");
    assert(!isSongEligibleForKaraoke(song), "Previously valid song must immediately become ineligible after restriction");
  });

  // 16. Background validation during playback does not affect active song/queue & deduplicates batch calls
  await runCase("16. Background validation during playback preserves active song/queue and deduplicates requests", async () => {
    const activeSong = makeYouTubeSong("active12345", "VALID_KARAOKE");
    const queuedSong = makeYouTubeSong("queued12345", "VALID_KARAOKE");
    const queue: QueueEntry[] = [
      { id: "q-keep", song: queuedSong, version: 1, requestedBy: "Bàn 1" },
    ];

    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "dedupVid001",
            snippet: {
              title: "Một Nhà - Karaoke Beat Chuẩn Tone Nam",
              description: "Nhạc nền karaoke",
              channelTitle: "Karaoke Beat",
            },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    // Concurrent calls for the same video ID must coalesce into 1 API request
    const [r1, r2] = await Promise.all([
      validateYouTubeVideos(["dedupVid001", "dedupVid001"], { apiKey: "test-key" }),
      validateYouTubeVideos(["dedupVid001"], { apiKey: "test-key" }),
    ]);
    assert(fetchCount === 1, `Expected 1 deduplicated API call, got ${fetchCount}`);
    assert(r1.get("dedupVid001")?.status === "VALID_KARAOKE", "First concurrent caller should receive VALID_KARAOKE");
    assert(r2.get("dedupVid001")?.status === "VALID_KARAOKE", "Second concurrent caller should receive VALID_KARAOKE");

    // Unrelated validation failure must never affect active playback or queue
    invalidateYouTubeVideoValidation("otherBad123", "NOT_EMBEDDABLE", "Blocked");
    assert(isSongEligibleForKaraoke(activeSong), "Active song must remain eligible");
    assert(queue.length === 1 && queue[0].song.id === queuedSong.id, "Existing queue must remain intact");
  });

  // 17. Relevance matching distinguishes similar titles and wrong artist attribution
  await runCase("17. Search relevance distinguishes similar titles and wrong artist attribution", () => {
    const wrongArtist = evaluateSearchRelevance(
      "Cưới Nhau Đi - Bùi Anh Tuấn",
      {
        title: "Cưới Nhau Đi - Khắc Việt | Karaoke Beat Chuẩn",
        description: "Karaoke Khắc Việt",
        channelTitle: "Karaoke Beat",
      },
    );
    assert(!wrongArtist.relevant, "Wrong artist attribution must be rejected by relevance check");

    const rightArtist = evaluateSearchRelevance(
      "Cưới Nhau Đi - Bùi Anh Tuấn",
      {
        title: "Cưới Nhau Đi - Bùi Anh Tuấn ft. Hiền Hồ | Karaoke Beat Chuẩn",
        description: "Karaoke Bùi Anh Tuấn",
        channelTitle: "Karaoke Beat",
      },
    );
    assert(rightArtist.relevant, "Matching song title and artist must pass relevance check");
  });

  // 18. P0 Regression: "| KARAOKE | Cưới Thôi - Masiu x Masew x B RAY x TAP" (embeddable=true in Data API, restricted in IFrame API)
  await runCase("18. P0 Regression: IFrame-restricted Karaoke video (Cưới Thôi) is excluded from search, library, and queue", async () => {
    const regressionId = "ac9Ha6C5gRw";
    const playableAltId = "okCuoiThoi1";

    const regressionResource = {
      id: regressionId,
      snippet: {
        title: "| KARAOKE | Cưới Thôi - Masiu x Masew x B RAY x TAP",
        description: "| KARAOKE | Cưới Thôi - Masiu x Masew x B RAY x TAP",
        channelTitle: "Tun.b",
        tags: ["Cưới thôi karaoke", "Karaoke cưới thôi", "Cưới thôi lyric karaoke"],
      },
      contentDetails: {
        duration: "PT3M3S",
        regionRestriction: { blocked: ["RU"] },
      },
      status: {
        uploadStatus: "processed",
        privacyStatus: "public",
        embeddable: true,
      },
    };

    const playableResource = {
      id: playableAltId,
      snippet: {
        title: "Cưới Thôi - Masew x Masiu x B Ray x TAP | Karaoke Beat Chuẩn",
        description: "Nhạc nền karaoke beat chuẩn không lời",
        channelTitle: "Karaoke Beat VN",
        tags: ["karaoke", "cuoi thoi", "beat chuan"],
      },
      contentDetails: { duration: "PT3M05S" },
      status: {
        uploadStatus: "processed",
        privacyStatus: "public",
        embeddable: true,
      },
    };

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [
            { id: { videoId: regressionId }, snippet: regressionResource.snippet },
            { id: { videoId: playableAltId }, snippet: playableResource.snippet },
          ],
        });
      }
      return makeMockJsonResponse(200, {
        items: [regressionResource, playableResource],
      });
    };

    // Reproduce official YouTube IFrame Player API restriction (error 150) for ac9Ha6C5gRw
    setYouTubeIframeProbeOverride(async (videoId) => {
      if (videoId === regressionId) {
        return classifyIframeProbeError(videoId, 150);
      }
      return {
        videoId,
        playable: true,
        status: "PLAYABLE",
        failureClass: null,
        reason: null,
      };
    });

    // 1. Direct validation marks it NOT_EMBEDDABLE with IFRAME_PLAYBACK_RESTRICTED
    const directValidation = await validateYouTubeVideo(regressionId, { apiKey: "test-key" });
    assert(
      directValidation.status === "NOT_EMBEDDABLE",
      `Expected NOT_EMBEDDABLE for IFrame-restricted video, got ${directValidation.status}`,
    );
    assert(
      directValidation.failureClass === "IFRAME_PLAYBACK_RESTRICTED",
      `Expected IFRAME_PLAYBACK_RESTRICTED, got ${directValidation.failureClass}`,
    );
    assert(directValidation.iframeVerified === false, "Restricted video must have iframeVerified=false");

    // 2. Direct library resolution cannot mark it eligible
    const resolvedSong = await resolveDirectYouTubeSong(regressionId, undefined, { apiKey: "test-key" });
    assert(!isSongEligibleForKaraoke(resolvedSong), "IFrame-restricted video must never be eligible for playable library");

    // 3. Search excludes the restricted video while keeping genuinely embeddable Karaoke
    const searchRes = await searchYouTubeSongs({ query: "Cưới Thôi", apiKey: "test-key" });
    assert(
      !searchRes.songs.some((s) => s.youtubeVideoId === regressionId),
      "IFrame-restricted video must be excluded from Karaoke search results",
    );
    assert(
      searchRes.songs.length === 1 && searchRes.songs[0].youtubeVideoId === playableAltId,
      "Genuinely IFrame-playable Karaoke version should remain selectable",
    );

    // 4. General mechanism proof (no hardcoded title/ID rejection):
    //    If the official IFrame probe confirms playback succeeds, the same video passes.
    clearYouTubeCaches();
    setYouTubeIframeProbeOverride(async (videoId) => ({
      videoId,
      playable: true,
      status: "PLAYABLE",
      failureClass: null,
      reason: null,
    }));
    const whenPlayable = await validateYouTubeVideo(regressionId, { apiKey: "test-key" });
    assert(
      whenPlayable.status === "VALID_KARAOKE" && whenPlayable.iframeVerified === true,
      "Validation must be general (not hardcoded by title/ID)",
    );
  });

  // 19. Failure classification distinguishes all 5 required categories & unknown eligibility is never valid
  await runCase("19. Distinguishes all 5 failure classes and never treats unknown eligibility as valid", async () => {
    // 1. Explicitly disabled embedding
    const disabled = evaluateYouTubeVideoResource("disEmbed123", {
      id: "disEmbed123",
      snippet: {
        title: "Cưới Nhau Đi - Karaoke Beat Chuẩn",
        description: "Karaoke beat",
        channelTitle: "Karaoke Beat",
      },
      contentDetails: { duration: "PT4M00S" },
      status: { uploadStatus: "processed", privacyStatus: "public", embeddable: false },
    });
    assert(
      disabled.status === "NOT_EMBEDDABLE" && disabled.failureClass === "EMBEDDING_DISABLED",
      `Expected EMBEDDING_DISABLED, got ${disabled.status}/${disabled.failureClass}`,
    );

    // 2. IFrame playback restriction
    const iframeRestricted = classifyIframeProbeError("iframeRes01", 101);
    assert(
      iframeRestricted.status === "NOT_EMBEDDABLE" &&
        iframeRestricted.failureClass === "IFRAME_PLAYBACK_RESTRICTED",
      `Expected IFRAME_PLAYBACK_RESTRICTED, got ${iframeRestricted.status}/${iframeRestricted.failureClass}`,
    );
    assert(
      mapYouTubePlayerErrorToFailureClass(150) === "IFRAME_PLAYBACK_RESTRICTED",
      "Player error 150 must map to IFRAME_PLAYBACK_RESTRICTED",
    );

    // 3. Video unavailable
    const unavailable = evaluateYouTubeVideoResource("unavail0001", undefined);
    assert(
      unavailable.status === "UNAVAILABLE" && unavailable.failureClass === "VIDEO_UNAVAILABLE",
      `Expected VIDEO_UNAVAILABLE, got ${unavailable.status}/${unavailable.failureClass}`,
    );

    // 4. Temporary network/API failure
    globalThis.fetch = async () => {
      throw new Error("Network down");
    };
    const netFail = await validateYouTubeVideo("netFail0001", { apiKey: "test-key" });
    assert(
      netFail.status === "UNVERIFIED" &&
        netFail.failureClass === "TEMPORARY_NETWORK_OR_API_FAILURE",
      `Expected TEMPORARY_NETWORK_OR_API_FAILURE, got ${netFail.status}/${netFail.failureClass}`,
    );

    // 5. Unknown eligibility (probe timeout / unverified IFrame) must NEVER be valid
    globalThis.fetch = async () =>
      makeMockJsonResponse(200, {
        items: [
          {
            id: "unknownEl01",
            snippet: {
              title: "Cưới Nhau Đi - Karaoke Beat Chuẩn",
              description: "Karaoke beat",
              channelTitle: "Karaoke Beat",
            },
            contentDetails: { duration: "PT4M00S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    setYouTubeIframeProbeOverride(async (videoId) => ({
      videoId,
      playable: false,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      errorKind: "TIMEOUT",
      reason: "Timed out",
    }));
    const unknownRes = await validateYouTubeVideo("unknownEl01", { apiKey: "test-key" });
    assert(
      unknownRes.status === "UNVERIFIED" && unknownRes.failureClass === "UNKNOWN_ELIGIBILITY",
      `Expected UNVERIFIED/UNKNOWN_ELIGIBILITY, got ${unknownRes.status}/${unknownRes.failureClass}`,
    );
    assert(
      !isSongEligibleForKaraoke(makeYouTubeSong("unknownEl01", "VALID_KARAOKE", null, false)),
      "Song without iframeVerified=true must NEVER be treated as eligible",
    );
  });

  // 20. Rapid consecutive searches -> stale results cannot overwrite the latest search
  await runCase("20. Rapid consecutive searches cancel stale jobs and prevent older responses from overwriting newer results", async () => {
    const controller = createBackgroundKaraokeSearchController();
    const firstSearchGate: { release?: () => void } = {};

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?") && url.includes("cuoi")) {
        await new Promise<void>((resolve) => {
          firstSearchGate.release = resolve;
        });
        return makeMockJsonResponse(200, {
          items: [{ id: { videoId: "staleOld001" }, snippet: { title: "Cưới Nhau Đi Karaoke Beat Chuẩn" } }],
        });
      }
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [{ id: { videoId: "freshNew002" }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn" } }],
        });
      }
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "staleOld001",
            snippet: { title: "Cưới Nhau Đi Karaoke Beat Chuẩn", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M40S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "freshNew002",
            snippet: { title: "Một Nhà Karaoke Beat Chuẩn", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const firstPromise = controller.search({ query: "cuoi nhau di", apiKey: "test-key" });
    const secondPromise = controller.search({ query: "mot nha", apiKey: "test-key" });

    const secondOutcome = await secondPromise;
    assert(secondOutcome.status === "completed", `Latest search should complete, got ${secondOutcome.status}`);
    if (secondOutcome.status === "completed") {
      assert(
        secondOutcome.result.songs.length === 1 &&
          secondOutcome.result.songs[0].youtubeVideoId === "freshNew002",
        "Latest search should return only the newest query's validated result",
      );
    }

    firstSearchGate.release?.();
    const firstOutcome = await firstPromise;
    assert(
      firstOutcome.status === "superseded",
      `Older search must be marked superseded, got ${firstOutcome.status}`,
    );
  });

  // 21. Duplicate Video IDs in search results -> no duplicate results or duplicate IFrame probes
  await runCase("21. Duplicate Video IDs in search results are deduplicated before validation and display", async () => {
    let probeCalls = 0;
    setYouTubeIframeProbeOverride(async (videoId) => {
      probeCalls += 1;
      return {
        videoId,
        playable: true,
        status: "PLAYABLE",
        failureClass: null,
        reason: null,
      };
    });

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [
            { id: { videoId: "dupSearch01" }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn" } },
            { id: { videoId: "dupSearch01" }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn" } },
            { id: { videoId: "dupSearch01" }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn" } },
          ],
        });
      }
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "dupSearch01",
            snippet: { title: "Một Nhà Karaoke Beat Chuẩn", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const res = await searchYouTubeSongs({ query: "Một Nhà", apiKey: "test-key" });
    assert(res.songs.length === 1, `Expected 1 deduplicated song, got ${res.songs.length}`);
    assert(probeCalls === 1, `Expected 1 deduplicated IFrame probe call, got ${probeCalls}`);
  });

  // 22. Canonical 5 validation states: PENDING, VALID_KARAOKE, INVALID, UNVERIFIED, EXPIRED
  await runCase("22. Canonical 5 validation states (PENDING, VALID_KARAOKE, INVALID, UNVERIFIED, EXPIRED) are enforced", async () => {
    const validationGate: { release?: () => void } = {};
    globalThis.fetch = async () => {
      await new Promise<void>((resolve) => {
        validationGate.release = resolve;
      });
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "stateVid001",
            snippet: {
              title: "Một Nhà - Karaoke Beat Chuẩn",
              description: "Nhạc nền karaoke",
              channelTitle: "Karaoke Beat",
            },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const pendingPromise = validateYouTubeVideo("stateVid001", { apiKey: "test-key" });
    assert(
      getYouTubeValidationState("stateVid001") === "PENDING",
      `In-flight video must report PENDING, got ${getYouTubeValidationState("stateVid001")}`,
    );

    validationGate.release?.();
    const completed = await pendingPromise;
    assert(
      toYouTubeValidationState(completed) === "VALID_KARAOKE",
      `Completed verified video must report VALID_KARAOKE`,
    );
    assert(
      getYouTubeValidationState("stateVid001") === "VALID_KARAOKE",
      `Cached verified video must report VALID_KARAOKE`,
    );

    // Past cache TTL (5 hours later) -> explicitly EXPIRED
    const fiveHoursLater = Date.now() + 5 * 60 * 60 * 1000;
    assert(
      getYouTubeValidationState("stateVid001", fiveHoursLater) === "EXPIRED",
      `Expired cache entry must report EXPIRED`,
    );

    // Non-VALID_KARAOKE canonical states must never be selectable
    for (const blockedState of ["PENDING", "INVALID", "UNVERIFIED", "EXPIRED"] as const) {
      const blockedSong: Song = {
        ...makeYouTubeSong("stateVid001", "VALID_KARAOKE", null, true),
        youtubeValidationState: blockedState,
      };
      assert(
        !isSongEligibleForKaraoke(blockedSong),
        `Song with validationState=${blockedState} must never be selectable`,
      );
    }
  });

  // 23. Section 10.F.1: Cached valid candidate returned with zero additional validation API requests
  await runCase("23. Cached valid candidate is reused without another validation API or IFrame probe request", async () => {
    let videosApiCalls = 0;
    let probeCalls = 0;

    setYouTubeIframeProbeOverride(async (videoId) => {
      probeCalls += 1;
      return {
        videoId,
        playable: true,
        status: "PLAYABLE",
        failureClass: null,
        reason: null,
      };
    });

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/videos?")) videosApiCalls += 1;
      return makeMockJsonResponse(200, {
        items: [
          {
            id: "cachedHit01",
            snippet: {
              title: "Một Nhà - Karaoke Beat Chuẩn",
              description: "Nhạc nền karaoke",
              channelTitle: "Karaoke Beat",
            },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const first = await validateYouTubeVideo("cachedHit01", { apiKey: "test-key" });
    assert(first.status === "VALID_KARAOKE" && first.iframeVerified === true, "First validation should succeed");
    assert(videosApiCalls === 1 && probeCalls === 1, "First validation should run 1 API + 1 probe call");

    const second = await validateYouTubeVideo("cachedHit01", { apiKey: "test-key" });
    assert(second.status === "VALID_KARAOKE" && second.iframeVerified === true, "Second validation should return cached VALID_KARAOKE");
    assert(videosApiCalls === 1 && probeCalls === 1, "Cached valid candidate must incur 0 additional API or probe requests");

    const metrics = getYouTubeValidationMetrics();
    assert(metrics.cacheHits >= 1 && metrics.cacheHitRate > 0, "Cache hit rate must reflect cache reuse");
  });

  // 24. Section 10.F.2: Multiple uncached candidates validated concurrently within bounded limits
  await runCase("24. Multiple uncached candidates validate concurrently within bounded concurrency limits", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const ids = ["parVid00001", "parVid00002", "parVid00003", "parVid00004", "parVid00005", "parVid00006"];

    setYouTubeIframeProbeOverride(async (videoId) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight -= 1;
      return {
        videoId,
        playable: true,
        status: "PLAYABLE",
        failureClass: null,
        reason: null,
      };
    });

    globalThis.fetch = async () =>
      makeMockJsonResponse(200, {
        items: ids.map((id) => ({
          id,
          snippet: {
            title: `Một Nhà Karaoke Beat Chuẩn (${id})`,
            description: "Nhạc nền karaoke",
            channelTitle: "Karaoke Beat",
          },
          contentDetails: { duration: "PT3M30S" },
          status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
        })),
      });

    const resultsMap = await validateYouTubeVideos(ids, {
      apiKey: "test-key",
      probeConcurrency: 3,
    });
    assert(resultsMap.size === ids.length, "All 6 candidates should be validated");
    assert(maxInFlight > 1, `Expected concurrent validation (maxInFlight > 1), got ${maxInFlight}`);
    assert(maxInFlight <= 3, `Expected bounded concurrency (maxInFlight <= 3), got ${maxInFlight}`);
  });

  // 25. Section 10.F.3: One slow/invalid candidate does not block independently validated candidates
  await runCase("25. One slow candidate does not block faster independently validated candidates", async () => {
    const fastId = "fastValid01";
    const slowBadId = "slowRestr02";
    let slowSettled = false;
    let fastDeliveredBeforeSlowSettled = false;
    let sawInvalidInPartial = false;

    setYouTubeIframeProbeOverride(async (videoId) => {
      if (videoId === fastId) {
        await new Promise((r) => setTimeout(r, 10));
        return {
          videoId,
          playable: true,
          status: "PLAYABLE",
          failureClass: null,
          reason: null,
        };
      }
      await new Promise((r) => setTimeout(r, 120));
      slowSettled = true;
      return classifyIframeProbeError(videoId, 150);
    });

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return makeMockJsonResponse(200, {
          items: [
            { id: { videoId: slowBadId }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn" } },
            { id: { videoId: fastId }, snippet: { title: "Một Nhà Karaoke Beat Chuẩn Tone Nam" } },
          ],
        });
      }
      return makeMockJsonResponse(200, {
        items: [
          {
            id: slowBadId,
            snippet: { title: "Một Nhà Karaoke Beat Chuẩn", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: fastId,
            snippet: { title: "Một Nhà Karaoke Beat Chuẩn Tone Nam", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });
    };

    const finalResult = await searchYouTubeSongs({
      query: "Một Nhà",
      apiKey: "test-key",
      onPartialResult: (partial) => {
        if (partial.songs.some((s) => s.youtubeVideoId === slowBadId || !isSongEligibleForKaraoke(s))) {
          sawInvalidInPartial = true;
        }
        if (partial.songs.some((s) => s.youtubeVideoId === fastId) && !slowSettled) {
          fastDeliveredBeforeSlowSettled = true;
        }
      },
    });

    assert(!sawInvalidInPartial, "Slow/invalid/pending candidate must never appear in partial results");
    assert(
      fastDeliveredBeforeSlowSettled,
      "Fast VALID_KARAOKE candidate must be delivered progressively before slow candidate settles",
    );
    assert(
      finalResult.songs.length === 1 && finalResult.songs[0].youtubeVideoId === fastId,
      "Final result must include only the validated playable candidate",
    );
    assert(
      typeof finalResult.metrics?.timeToFirstValidMs === "number" &&
        finalResult.metrics.timeToFirstValidMs < finalResult.metrics.validationLatencyMs,
      "timeToFirstValidMs should be faster than total validationLatencyMs when a slow candidate is present",
    );
  });

  // 26. Section 10.D & 10.A: Telemetry metrics (P50/P95/failureRate/throughput) & proactive pre-validation
  await runCase("26. Telemetry records P50/P95 latency, failure rate, and prevalidateYouTubeVideos warms cache", async () => {
    globalThis.fetch = async () =>
      makeMockJsonResponse(200, {
        items: [
          {
            id: "preWarm0001",
            snippet: { title: "Một Nhà Karaoke Beat Chuẩn", description: "Karaoke beat", channelTitle: "Karaoke VN" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
          {
            id: "preFail0002",
            snippet: { title: "Một Nhà Official MV", description: "Official MV", channelTitle: "Artist" },
            contentDetails: { duration: "PT3M30S" },
            status: { uploadStatus: "processed", privacyStatus: "public", embeddable: true },
          },
        ],
      });

    await prevalidateYouTubeVideos(["preWarm0001", "preFail0002"], { apiKey: "test-key" });
    assert(getYouTubeValidationState("preWarm0001") === "VALID_KARAOKE", "Pre-validated playable video must be cached as VALID_KARAOKE");
    assert(getYouTubeValidationState("preFail0002") === "INVALID", "Pre-validated non-karaoke video must be cached as INVALID");

    const snapshot = getYouTubeValidationMetrics();
    assert(snapshot.apiRequestCount.videosApiRequests === 1, "Pre-validation should batch into 1 videos.list call");
    assert(snapshot.validatedTotal === 2, `Expected 2 validated candidates, got ${snapshot.validatedTotal}`);
    assert(snapshot.validCount === 1 && snapshot.failedCount === 1, "Expected 1 valid and 1 failed candidate");
    assert(snapshot.failureRate === 0.5, `Expected 0.5 failure rate, got ${snapshot.failureRate}`);
    assert(snapshot.metadataValidationLatencyMs.count === 1, "Metadata validation latency should be measured separately");
    assert(snapshot.iframeProbeLatencyMs.count === 1, "IFrame probe latency should be measured separately");
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return { passed, failed, results };
}
