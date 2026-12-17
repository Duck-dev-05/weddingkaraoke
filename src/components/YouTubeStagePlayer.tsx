import { useEffect, useRef, useState } from "react";
import {
  loadYouTubeIframeApi,
  type YtPlayerInstance,
} from "../services/youtubeIframeProbe";

function mapYouTubePlayerError(code: number): string {
  switch (code) {
    case 101:
    case 150:
      return "Video bị giới hạn phát nhúng từ phía nền tảng.";
    case 100:
      return "Video không còn khả dụng hoặc đã chuyển sang riêng tư.";
    case 2:
    case 5:
    default:
      return "Sự cố kỹ thuật tạm thời khi phát video.";
  }
}

export interface YouTubeStagePlayerProps {
  videoId: string;
  playbackSessionId: number;
  isPlaying: boolean;
  volume: number;
  muted: boolean;
  /** True for the single active audio/clock owner; false for muted follower previews. */
  isMaster?: boolean;
  /** Explicit seek command from user dragging the seek bar. */
  seekRequest?: { time: number; seq: number } | null;
  /** Initial playback position (seconds) to resume from when remounting after TV disconnect/reconnect. */
  initialTime?: number;
  /** Passive time reference for a secondary muted preview to stay in sync. */
  syncTime?: number;
  className?: string;
  onTimeUpdate?: (time: number, duration: number, playbackSessionId: number) => void;
  onEnded?: (playbackSessionId: number) => void;
  onError?: (
    message: string,
    code?: number,
    videoId?: string,
    playbackSessionId?: number,
  ) => void;
  onStateChange?: (
    state: "loading" | "playing" | "paused" | "ended" | "error",
    playbackSessionId: number,
  ) => void;
}

export function YouTubeStagePlayer({
  videoId,
  playbackSessionId,
  isPlaying,
  volume,
  muted,
  isMaster = true,
  seekRequest,
  initialTime,
  syncTime,
  className,
  onTimeUpdate,
  onEnded,
  onError,
  onStateChange,
}: YouTubeStagePlayerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YtPlayerInstance | null>(null);
  const readyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef<number>(0);
  const erroredVideoIdRef = useRef<string | null>(null);
  const [endedMask, setEndedMask] = useState(false);

  const propsRef = useRef({
    videoId,
    playbackSessionId,
    isPlaying,
    volume,
    muted,
    isMaster,
    initialTime,
    syncTime,
    onTimeUpdate,
    onEnded,
    onError,
    onStateChange,
  });
  propsRef.current = {
    videoId,
    playbackSessionId,
    isPlaying,
    volume,
    muted,
    isMaster,
    initialTime,
    syncTime,
    onTimeUpdate,
    onEnded,
    onError,
    onStateChange,
  };

  // Initialize player once on mount
  useEffect(() => {
    let cancelled = false;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;

        // Create a fresh mount node inside hostRef because YT.Player replaces it with an iframe
        const mountNode = document.createElement("div");
        hostRef.current.innerHTML = "";
        hostRef.current.appendChild(mountNode);

        const initial = propsRef.current;
        const playerVars: Record<string, string | number> = {
          autoplay: initial.isPlaying ? 1 : 0,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          iv_load_policy: 3,
          cc_load_policy: 0,
          playsinline: 1,
          fs: 0,
          disablekb: 1,
        };

        if (
          typeof initial.initialTime === "number" &&
          initial.initialTime > 1
        ) {
          playerVars.start = Math.floor(initial.initialTime);
        }

        if (
          typeof window !== "undefined" &&
          (window.location.origin.startsWith("http://") ||
            window.location.origin.startsWith("https://"))
        ) {
          playerVars.origin = window.location.origin;
        }

        loadedVideoIdRef.current = initial.videoId;
        erroredVideoIdRef.current = null;

        const player = new YT.Player(mountNode, {
          videoId: initial.videoId,
          width: "100%",
          height: "100%",
          playerVars,
          events: {
            onReady: ({ target }) => {
              if (cancelled) return;
              readyRef.current = true;
              try {
                target.unloadModule?.("captions");
                target.unloadModule?.("cc");
              } catch {
                // Ignore if captions module is not loaded
              }
              const current = propsRef.current;
              target.setVolume(Math.max(0, Math.min(100, current.volume)));
              if (current.muted || !current.isMaster) {
                target.mute();
              } else {
                target.unMute();
              }
              const resumeTarget =
                !current.isMaster &&
                typeof current.syncTime === "number" &&
                current.syncTime > 1
                  ? current.syncTime
                  : typeof current.initialTime === "number" &&
                      current.initialTime > 1
                    ? current.initialTime
                    : 0;
              if (resumeTarget > 1) {
                const cur = target.getCurrentTime?.() || 0;
                if (Math.abs(cur - resumeTarget) > 2) {
                  target.seekTo(resumeTarget, true);
                }
              }
              if (current.isPlaying) {
                target.playVideo();
              } else {
                target.pauseVideo();
              }
            },
            onStateChange: ({ data, target }) => {
              if (cancelled) return;
              const current = propsRef.current;

              if (data === YT.PlayerState.ENDED) {
                if (!current.isMaster) {
                  setEndedMask(true);
                  return;
                }
                const duration = target.getDuration?.() || 0;
                const currentTime = target.getCurrentTime?.() || 0;
                if (duration > 0 && currentTime < duration - 1.5) return;
                setEndedMask(true);
                current.onStateChange?.("ended", current.playbackSessionId);
                current.onEnded?.(current.playbackSessionId);
              } else if (data === YT.PlayerState.PLAYING) {
                setEndedMask(false);
                try {
                  target.unloadModule?.("captions");
                  target.unloadModule?.("cc");
                } catch {
                  // Ignore if captions module is not loaded
                }
                if (!current.isMaster) return;
                current.onStateChange?.("playing", current.playbackSessionId);
                const dur = Math.floor(target.getDuration() || 0);
                const cur = Math.floor(target.getCurrentTime() || 0);
                if (dur > 0) current.onTimeUpdate?.(cur, dur, current.playbackSessionId);
              } else if (data === YT.PlayerState.PAUSED) {
                if (!current.isMaster) return;
                current.onStateChange?.("paused", current.playbackSessionId);
              } else if (
                data === YT.PlayerState.BUFFERING ||
                data === YT.PlayerState.UNSTARTED
              ) {
                if (!current.isMaster) return;
                current.onStateChange?.("loading", current.playbackSessionId);
              }
            },
            onError: ({ data }) => {
              if (cancelled) return;
              const current = propsRef.current;
              const activeVid = loadedVideoIdRef.current ?? current.videoId;
              if (erroredVideoIdRef.current === activeVid) return;
              erroredVideoIdRef.current = activeVid;
              if (current.isMaster) {
                current.onStateChange?.("error", current.playbackSessionId);
                current.onError?.(
                  mapYouTubePlayerError(data),
                  data,
                  activeVid,
                  current.playbackSessionId,
                );
              }
            },
          },
        });

        playerRef.current = player;
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof Error
            ? error.message
            : "Không thể khởi tạo trình phát YouTube.";
        if (propsRef.current.isMaster) {
          propsRef.current.onStateChange?.(
            "error",
            propsRef.current.playbackSessionId,
          );
          propsRef.current.onError?.(
            message,
            -1,
            loadedVideoIdRef.current ?? propsRef.current.videoId,
            propsRef.current.playbackSessionId,
          );
        }
      });

    return () => {
      cancelled = true;
      readyRef.current = false;
      loadedVideoIdRef.current = null;
      try {
        playerRef.current?.destroy();
      } catch {
        // Ignore cleanup errors if iframe was already removed
      }
      playerRef.current = null;
    };
  }, []);

  // Switch video when videoId changes
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    if (loadedVideoIdRef.current === videoId) return;

    loadedVideoIdRef.current = videoId;
    erroredVideoIdRef.current = null;
    setEndedMask(false);
    const startAt =
      !isMaster && typeof syncTime === "number" && syncTime > 1 ? syncTime : 0;
    if (isPlaying) {
      player.loadVideoById(videoId, startAt);
    } else {
      player.cueVideoById(videoId, startAt);
    }
  }, [videoId, isPlaying, isMaster, syncTime]);

  // Sync play / pause state
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    try {
      if (isPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
    } catch {
      // Ignore transient state errors while loading
    }
  }, [isPlaying]);

  // Sync volume & mute
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    try {
      player.setVolume(Math.max(0, Math.min(100, volume)));
      if (muted || !isMaster) {
        player.mute();
      } else {
        player.unMute();
      }
    } catch {
      // Ignore transient errors
    }
  }, [volume, muted, isMaster]);

  // Apply explicit seek requests
  useEffect(() => {
    if (!seekRequest || seekRequest.seq === lastSeekSeqRef.current) return;
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    lastSeekSeqRef.current = seekRequest.seq;
    setEndedMask(false);
    try {
      player.seekTo(Math.max(0, seekRequest.time), true);
    } catch {
      // Ignore transient errors
    }
  }, [seekRequest]);

  // Keep secondary muted preview roughly synced to master clock
  useEffect(() => {
    if (isMaster || typeof syncTime !== "number") return;
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    try {
      const current = player.getCurrentTime();
      if (Number.isFinite(current) && Math.abs(current - syncTime) > 1.5) {
        player.seekTo(syncTime, true);
      }
    } catch {
      // Ignore transient errors
    }
  }, [isMaster, syncTime]);

  // Poll current time & duration when acting as master
  useEffect(() => {
    if (!isMaster) return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player || !readyRef.current) return;
      try {
        const cur = player.getCurrentTime();
        const dur = player.getDuration();
        if (Number.isFinite(cur) && Number.isFinite(dur) && dur > 0) {
          if (dur > 10 && dur - cur <= 0.6) {
            setEndedMask(true);
          }
          propsRef.current.onTimeUpdate?.(
            Math.floor(cur),
            Math.floor(dur),
            propsRef.current.playbackSessionId,
          );
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [isMaster]);

  return (
    <div
      className={
        className
          ? `yt-stage-player ${className}${endedMask ? " is-ended" : ""}`
          : `yt-stage-player${endedMask ? " is-ended" : ""}`
      }
      aria-label="Trình phát video YouTube Karaoke"
    >
      <div ref={hostRef} className="yt-stage-host" />
      {endedMask && <div className="yt-stage-end-curtain" aria-hidden="true" />}
    </div>
  );
}
