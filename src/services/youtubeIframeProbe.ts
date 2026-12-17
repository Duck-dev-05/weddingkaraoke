import type {
  YouTubeEligibilityFailureClass,
  YouTubeValidationErrorKind,
} from "../types";

export interface YtPlayerInstance {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo?(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  loadVideoById(videoId: string, startSeconds?: number): void;
  cueVideoById(videoId: string, startSeconds?: number): void;
  unloadModule?(moduleName: string): void;
  destroy(): void;
}

export interface YtNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YtPlayerInstance }) => void;
        onStateChange?: (event: {
          data: number;
          target: YtPlayerInstance;
        }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YtPlayerInstance;
  PlayerState: {
    UNSTARTED: -1;
    ENDED: 0;
    PLAYING: 1;
    PAUSED: 2;
    BUFFERING: 3;
    CUED: 5;
  };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YouTubeIframeProbeResult {
  videoId: string;
  playable: boolean;
  status: "PLAYABLE" | "NOT_EMBEDDABLE" | "UNAVAILABLE" | "UNVERIFIED";
  failureClass: YouTubeEligibilityFailureClass | null;
  errorCode?: number;
  errorKind?: YouTubeValidationErrorKind | null;
  reason: string | null;
}

export interface ProbeYouTubeIframeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type YouTubeIframeProbeFn = (
  videoId: string,
  options?: ProbeYouTubeIframeOptions,
) => Promise<YouTubeIframeProbeResult>;

const IFRAME_API_LOAD_TIMEOUT_MS = 10_000;
const DEFAULT_PROBE_TIMEOUT_MS = 7_000;
const DEFAULT_PROBE_CONCURRENCY = 4;

let ytApiPromise: Promise<YtNamespace> | null = null;
let probeHostContainer: HTMLDivElement | null = null;
let customProbeOverride: YouTubeIframeProbeFn | null = null;
const inFlightProbes = new Map<string, Promise<YouTubeIframeProbeResult>>();

/**
 * Registers a custom IFrame probe implementation for automated tests.
 * Pass `null` to restore the real official YouTube IFrame Player API probe.
 */
export function setYouTubeIframeProbeOverride(
  probeFn: YouTubeIframeProbeFn | null,
): void {
  customProbeOverride = probeFn;
  inFlightProbes.clear();
}

/**
 * Loads the official YouTube IFrame Player API (`https://www.youtube.com/iframe_api`)
 * once and shares the readiness promise across the stage player and background probe.
 */
export function loadYouTubeIframeApi(): Promise<YtNamespace> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Browser DOM unavailable"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YtNamespace>((resolve, reject) => {
    let settled = false;
    const finishResolve = (yt: YtNamespace) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutTimer);
      resolve(yt);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutTimer);
      ytApiPromise = null;
      reject(err);
    };

    const timeoutTimer = window.setTimeout(() => {
      if (window.YT?.Player) {
        finishResolve(window.YT);
      } else {
        finishReject(
          new Error("Hết thời gian tải YouTube IFrame Player API."),
        );
      }
    }, IFRAME_API_LOAD_TIMEOUT_MS);

    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousCallback?.();
      if (window.YT?.Player) {
        finishResolve(window.YT);
      } else {
        finishReject(new Error("YouTube IFrame API failed to initialize"));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        finishReject(
          new Error("Không thể tải trình phát YouTube. Kiểm tra kết nối mạng."),
        );
      };
      document.head.appendChild(script);
    } else if (window.YT?.Player) {
      finishResolve(window.YT);
    }
  });

  return ytApiPromise;
}

/**
 * Maps an official YouTube IFrame Player API `onError` code to an explicit
 * probe result and failure classification.
 */
export function classifyIframeProbeError(
  videoId: string,
  errorCode: number,
): YouTubeIframeProbeResult {
  if (errorCode === 101 || errorCode === 150) {
    return {
      videoId,
      playable: false,
      status: "NOT_EMBEDDABLE",
      failureClass: "IFRAME_PLAYBACK_RESTRICTED",
      errorCode,
      errorKind: null,
      reason:
        "Trình phát YouTube IFrame xác nhận video bị giới hạn phát nhúng (mã lỗi " +
        errorCode +
        ").",
    };
  }
  if (errorCode === 100) {
    return {
      videoId,
      playable: false,
      status: "UNAVAILABLE",
      failureClass: "VIDEO_UNAVAILABLE",
      errorCode,
      errorKind: null,
      reason:
        "Trình phát YouTube IFrame xác nhận video không khả dụng hoặc đã bị xoá/riêng tư (mã lỗi 100).",
    };
  }
  if (errorCode === 5) {
    return {
      videoId,
      playable: false,
      status: "UNVERIFIED",
      failureClass: "TEMPORARY_NETWORK_OR_API_FAILURE",
      errorCode,
      errorKind: "API_ERROR",
      reason: "Lỗi trình phát HTML5 tạm thời khi xác minh khả năng phát nhúng.",
    };
  }
  return {
    videoId,
    playable: false,
    status: "UNVERIFIED",
    failureClass: "UNKNOWN_ELIGIBILITY",
    errorCode,
    errorKind: null,
    reason: `Không thể xác nhận khả năng phát nhúng qua YouTube IFrame API (mã lỗi ${errorCode}).`,
  };
}

function getProbeHostContainer(): HTMLDivElement {
  if (probeHostContainer && document.body.contains(probeHostContainer)) {
    return probeHostContainer;
  }
  const container = document.createElement("div");
  container.setAttribute("data-vikara-yt-probe", "true");
  container.setAttribute("aria-hidden", "true");
  container.style.position = "fixed";
  container.style.left = "-9999px";
  container.style.top = "-9999px";
  container.style.width = "240px";
  container.style.height = "180px";
  container.style.opacity = "0.001";
  container.style.pointerEvents = "none";
  container.style.overflow = "hidden";
  container.style.zIndex = "-1";
  document.body.appendChild(container);
  probeHostContainer = container;
  return container;
}

/**
 * Verifies actual embedded playback eligibility for a single YouTube video
 * using the official YouTube IFrame Player API (`YT.Player`).
 *
 * - Runs completely muted and off-screen so zero audio or UI leaks to guests.
 * - Confirms `YT.PlayerState.PLAYING` before marking `playable: true`, then
 *   immediately stops and destroys the probe player.
 * - Maps IFrame error codes 101/150 to `IFRAME_PLAYBACK_RESTRICTED` (`NOT_EMBEDDABLE`)
 *   and 100 to `VIDEO_UNAVAILABLE` (`UNAVAILABLE`).
 * - Never treats unknown eligibility or timeouts as playable.
 */
export async function probeYouTubeIframeEmbeddability(
  videoId: string,
  options: ProbeYouTubeIframeOptions = {},
): Promise<YouTubeIframeProbeResult> {
  const cleanId = videoId.trim();
  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  if (customProbeOverride) {
    return customProbeOverride(cleanId, options);
  }

  const existing = inFlightProbes.get(cleanId);
  if (existing) {
    if (!options.signal) return existing;
    return new Promise<YouTubeIframeProbeResult>((resolve, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      options.signal!.addEventListener("abort", onAbort, { once: true });
      existing.then(
        (res) => {
          options.signal?.removeEventListener("abort", onAbort);
          resolve(res);
        },
        (err) => {
          options.signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
  }

  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      videoId: cleanId,
      playable: false,
      status: "UNVERIFIED",
      failureClass: "UNKNOWN_ELIGIBILITY",
      errorKind: null,
      reason:
        "Không thể xác minh phát nhúng qua YouTube IFrame API ngoài môi trường trình duyệt.",
    };
  }

  const probePromise = runDomIframeProbe(
    cleanId,
    options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
  );
  inFlightProbes.set(cleanId, probePromise);
  probePromise.finally(() => {
    inFlightProbes.delete(cleanId);
  });

  if (!options.signal) return probePromise;
  return new Promise<YouTubeIframeProbeResult>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    options.signal!.addEventListener("abort", onAbort, { once: true });
    probePromise.then(
      (res) => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve(res);
      },
      (err) => {
        options.signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function runDomIframeProbe(
  videoId: string,
  timeoutMs: number,
): Promise<YouTubeIframeProbeResult> {
  let YT: YtNamespace;
  try {
    YT = await loadYouTubeIframeApi();
  } catch (err) {
    return {
      videoId,
      playable: false,
      status: "UNVERIFIED",
      failureClass: "TEMPORARY_NETWORK_OR_API_FAILURE",
      errorKind: "NETWORK",
      reason:
        err instanceof Error
          ? err.message
          : "Không thể tải YouTube IFrame Player API để xác minh phát nhúng.",
    };
  }

  return new Promise<YouTubeIframeProbeResult>((resolve) => {
    const container = getProbeHostContainer();
    const wrapper = document.createElement("div");
    wrapper.style.width = "240px";
    wrapper.style.height = "180px";
    const mountNode = document.createElement("div");
    wrapper.appendChild(mountNode);
    container.appendChild(wrapper);

    let player: YtPlayerInstance | null = null;
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      try {
        player?.pauseVideo();
      } catch {
        // Ignore cleanup errors
      }
      try {
        player?.stopVideo?.();
      } catch {
        // Ignore cleanup errors
      }
      try {
        player?.destroy();
      } catch {
        // Ignore cleanup errors
      }
      player = null;
      wrapper.remove();
    };

    const settle = (result: YouTubeIframeProbeResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      settle({
        videoId,
        playable: false,
        status: "UNVERIFIED",
        failureClass: "UNKNOWN_ELIGIBILITY",
        errorKind: "TIMEOUT",
        reason:
          "Hết thời gian chờ YouTube IFrame Player API xác nhận khả năng phát nhúng.",
      });
    }, timeoutMs);

    const playerVars: Record<string, string | number> = {
      autoplay: 1,
      mute: 1,
      controls: 0,
      modestbranding: 1,
      rel: 0,
      iv_load_policy: 3,
      cc_load_policy: 0,
      playsinline: 1,
      fs: 0,
      disablekb: 1,
      enablejsapi: 1,
    };

    if (
      window.location.origin.startsWith("http://") ||
      window.location.origin.startsWith("https://")
    ) {
      playerVars.origin = window.location.origin;
    }

    try {
      player = new YT.Player(mountNode, {
        videoId,
        width: 240,
        height: 180,
        playerVars,
        events: {
          onReady: ({ target }) => {
            if (settled) return;
            try {
              target.mute();
              target.setVolume(0);
              target.playVideo();
            } catch {
              // Wait for state change or timeout
            }
          },
          onStateChange: ({ data, target }) => {
            if (settled) return;
            if (data === YT.PlayerState.PLAYING) {
              try {
                target.mute();
                target.pauseVideo();
                target.stopVideo?.();
              } catch {
                // Ignore stop errors
              }
              settle({
                videoId,
                playable: true,
                status: "PLAYABLE",
                failureClass: null,
                reason: null,
              });
            }
          },
          onError: ({ data }) => {
            if (settled) return;
            settle(classifyIframeProbeError(videoId, data));
          },
        },
      });
    } catch {
      settle({
        videoId,
        playable: false,
        status: "UNVERIFIED",
        failureClass: "UNKNOWN_ELIGIBILITY",
        errorKind: "API_ERROR",
        reason: "Không thể khởi tạo trình phát YouTube IFrame để xác minh.",
      });
    }
  });
}

/**
 * Probes multiple YouTube video IDs with bounded concurrency so search validation
 * stays responsive while verifying every candidate through the official IFrame API.
 */
export async function probeYouTubeIframeEmbeddabilityBatch(
  videoIds: readonly string[],
  options: ProbeYouTubeIframeOptions & {
    concurrency?: number;
    probeFn?: YouTubeIframeProbeFn;
    onResult?: (result: YouTubeIframeProbeResult) => void;
  } = {},
): Promise<Map<string, YouTubeIframeProbeResult>> {
  const uniqueIds = [...new Set(videoIds.map((id) => id.trim()).filter(Boolean))];
  const results = new Map<string, YouTubeIframeProbeResult>();
  if (uniqueIds.length === 0) return results;

  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_PROBE_CONCURRENCY);
  const probe = options.probeFn ?? probeYouTubeIframeEmbeddability;
  let cursor = 0;

  const worker = async () => {
    while (cursor < uniqueIds.length) {
      if (options.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const id = uniqueIds[cursor];
      cursor += 1;
      const res = await probe(id, {
        signal: options.signal,
        timeoutMs: options.timeoutMs,
      });
      if (options.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      results.set(id, res);
      options.onResult?.(res);
    }
  };

  const workerCount = Math.min(concurrency, uniqueIds.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

