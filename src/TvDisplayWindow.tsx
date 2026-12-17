import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { RingsMark } from "./components/Brand";
import { TvOverlay } from "./components/TvOverlay";
import { shouldAcceptTvPresentation } from "./playbackSession";
import {
  TV_CLOSE_EVENT,
  TV_ENDED_EVENT,
  TV_ERROR_EVENT,
  TV_PROGRESS_EVENT,
  TV_READY_EVENT,
  TV_STATE_EVENT,
  TV_WELCOME_MEDIA_ERROR_EVENT,
  type TvDisplayState,
} from "./tvDisplay";

export default function TvDisplayWindow() {
  const [state, setState] = useState<TvDisplayState | null>(null);
  const stateRef = useRef<TvDisplayState | null>(null);

  // Hide the mouse cursor on the TV after a few seconds of no movement.
  useEffect(() => {
    let idleTimer: number | undefined;
    const showCursor = () => {
      document.body.classList.remove("tv-cursor-hidden");
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(
        () => document.body.classList.add("tv-cursor-hidden"),
        2500,
      );
    };
    showCursor();
    window.addEventListener("mousemove", showCursor);
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener("mousemove", showCursor);
      document.body.classList.remove("tv-cursor-hidden");
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let readyTimer: number | undefined;
    let unlistenState: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;

    void Promise.all([
      listen<TvDisplayState>(TV_STATE_EVENT, ({ payload }) => {
        const currentSessionId = stateRef.current?.playbackSessionId ?? 0;
        if (!shouldAcceptTvPresentation(payload.playbackSessionId, currentSessionId)) return;
        stateRef.current = payload;
        setState(payload);
        if (readyTimer !== undefined) window.clearInterval(readyTimer);
      }),
      getCurrentWindow().onCloseRequested(() => {
        // Alt+F4 etc. The window is destroyed right after this handler.
        void emitTo("main", TV_CLOSE_EVENT).catch(() => undefined);
      }),
    ]).then(([stopState, stopClose]) => {
      if (cancelled) {
        stopState();
        stopClose();
        return;
      }
      unlistenState = stopState;
      unlistenClose = stopClose;
      void emitTo("main", TV_READY_EVENT).catch(() => undefined);
      readyTimer = window.setInterval(
        () => void emitTo("main", TV_READY_EVENT).catch(() => undefined),
        900,
      );
    });

    return () => {
      cancelled = true;
      if (readyTimer !== undefined) window.clearInterval(readyTimer);
      unlistenState?.();
      unlistenClose?.();
    };
  }, []);

  if (!state) {
    let initialLight = false;
    try {
      initialLight = window.localStorage.getItem("vikara.extDarkTheme.v1") === "false";
    } catch {
      initialLight = false;
    }
    return (
      <div
        className={`tv-connecting${initialLight ? " tv-theme-light" : ""}`}
        role="status"
      >
        <span className="tv-connecting-emblem" aria-hidden="true">
          <RingsMark />
        </span>
        <span className="tv-connecting-brand">ViKara Wedding</span>
        <p>Đang đồng bộ màn hình sân khấu…</p>
      </div>
    );
  }

  return (
    <TvOverlay
      {...state}
      standalone
      onYouTubeTimeUpdate={(time, duration, playbackSessionId) => {
        void emitTo("main", TV_PROGRESS_EVENT, {
          playbackSessionId,
          time,
          duration,
        }).catch(
          () => undefined,
        );
      }}
      onYouTubeEnded={(endedPlaybackSessionId) => {
        void emitTo("main", TV_ENDED_EVENT, {
          playbackSessionId: endedPlaybackSessionId,
        }).catch(() => undefined);
      }}
      onYouTubeError={(message, code, videoId, playbackSessionId) => {
        if (playbackSessionId === undefined) return;
        void emitTo("main", TV_ERROR_EVENT, {
          playbackSessionId,
          message,
          code,
          videoId,
        }).catch(
          () => undefined,
        );
      }}
      onWelcomeMediaError={(source, reason) => {
        void emitTo("main", TV_WELCOME_MEDIA_ERROR_EVENT, {
          source,
          reason,
        }).catch(() => undefined);
      }}
      onClose={() => {
        void emitTo("main", TV_CLOSE_EVENT)
          .catch(() => undefined)
          .finally(() => {
            void getCurrentWindow().close().catch(() => undefined);
          });
      }}
    />
  );
}
