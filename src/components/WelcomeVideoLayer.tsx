import { useEffect, useRef, useState } from "react";
import type { WelcomeMediaConfig } from "../types";
import { resolveWelcomeMediaPlaybackUrl } from "../welcomeMedia";

interface WelcomeVideoLayerProps {
  config: WelcomeMediaConfig;
  volume: number;
  muted: boolean;
  onPlaybackError: (source: string, reason: string) => void;
}

/**
 * Full-screen local wedding video player for External TV Mode Welcome/Idle state.
 * Completely independent from YouTubeStagePlayer.
 * Explicitly stops playback and releases audio output on unmount or error.
 */
export function WelcomeVideoLayer({
  config,
  volume,
  muted,
  onPlaybackError,
}: WelcomeVideoLayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const errorReportedRef = useRef(false);
  const onErrorRef = useRef(onPlaybackError);
  onErrorRef.current = onPlaybackError;

  // Resolve playback URL whenever the configured source/version changes
  useEffect(() => {
    let cancelled = false;
    let revokeFn: (() => void) | null = null;
    errorReportedRef.current = false;
    setMediaUrl(null);

    void resolveWelcomeMediaPlaybackUrl(config)
      .then((resolved) => {
        if (cancelled) {
          resolved?.revoke();
          return;
        }
        if (!resolved) {
          errorReportedRef.current = true;
          onErrorRef.current(
            config.source,
            "Không tìm thấy tệp video chào mừng đã cấu hình.",
          );
          return;
        }
        revokeFn = resolved.revoke;
        setMediaUrl(resolved.url);
      })
      .catch(() => {
        if (cancelled) return;
        errorReportedRef.current = true;
        onErrorRef.current(
          config.source,
          "Không thể nạp tệp video chào mừng.",
        );
      });

    return () => {
      cancelled = true;
      revokeFn?.();
    };
  }, [config.storage, config.source, config.updatedAt]);

  // Sync volume & mute without restarting playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = Math.max(0, Math.min(1, volume / 100));
    video.muted = muted;
  }, [volume, muted]);

  // Start from the beginning on mount/source change, and strictly release media on unmount
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mediaUrl) return;

    let cancelled = false;
    video.currentTime = 0;
    video.volume = Math.max(0, Math.min(1, volume / 100));
    video.muted = muted;

    const startPlayback = async () => {
      try {
        await video.play();
      } catch (err) {
        if (cancelled) return;
        // If autoplay with audio is blocked by webview policy, fall back to muted autoplay
        // rather than leaving the TV frozen on a frame.
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          video.muted = true;
          try {
            await video.play();
            return;
          } catch {
            // Fall through to error handler below.
          }
        }
        if (!cancelled && !errorReportedRef.current) {
          errorReportedRef.current = true;
          onErrorRef.current(
            config.source,
            "Trình phát không thể khởi chạy video chào mừng.",
          );
        }
      }
    };

    void startPlayback();

    return () => {
      cancelled = true;
      try {
        video.pause();
        video.muted = true;
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore cleanup errors during window teardown
      }
    };
    // Intentionally start/restart only when mediaUrl or configured video changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaUrl, config.source, config.updatedAt]);

  if (!mediaUrl) {
    return null;
  }

  return (
    <video
      ref={videoRef}
      className="tv-welcome-video-layer"
      src={mediaUrl}
      loop
      playsInline
      preload="auto"
      aria-label="Video chào mừng tiệc cưới"
      onEnded={() => {
        // Native `loop` normally restarts playback without firing `ended`.
        // Safety net: restart the same element immediately from the start.
        const video = videoRef.current;
        if (!video) return;
        try {
          video.currentTime = 0;
          void video.play().catch(() => undefined);
        } catch {
          // Ignore restart errors; the error handler below reports real failures.
        }
      }}
      onError={() => {
        const video = videoRef.current;
        if (video) {
          try {
            video.pause();
            video.muted = true;
            video.removeAttribute("src");
            video.load();
          } catch {
            // Ignore cleanup errors
          }
        }
        if (!errorReportedRef.current) {
          errorReportedRef.current = true;
          onErrorRef.current(
            config.source,
            "Video chào mừng gặp lỗi khi phát hoặc tệp không còn khả dụng.",
          );
        }
      }}
    />
  );
}
