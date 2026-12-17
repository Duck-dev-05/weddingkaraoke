import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { HistoryModal } from "./components/HistoryModal";
import { Sidebar, type ExternalPanelKey } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import { TvControlWorkspace } from "./components/TvControlWorkspace";
import { DEFAULT_COUPLE, DEFAULT_SETTINGS } from "./data";
import {
  initializeDatabase,
  registerDatabaseShutdownFlush,
  saveSnapshot,
  type DbSnapshot,
} from "./db";
import {
  DEFAULT_TV_DISPLAY_CONFIG,
  DISPLAY_POLL_INTERVAL_MS,
  DISPLAY_SETTLE_DELAYS_MS,
  closeTvWindow,
  hideTvWindow,
  getTvWindow,
  getTvWindowFullscreen,
  normalizeTvDisplayConfig,
  needsPlacement,
  openTvWindow,
  placeOnMonitor,
  reopenTvWindow,
  scanDisplays,
  setTvWindowFullscreen,
  type DisplayInfo,
  type TvDisplayConfig,
} from "./externalDisplay";
import { useOperatorHotkeys } from "./hooks/useOperatorHotkeys";
import {
  decideQueueAdvance,
  shouldHandlePlaybackEnded,
  shouldHandlePlaybackError,
  shouldRecordPlaybackHistory,
} from "./playbackSession";
import { mergePersistedSettingsWithPendingChanges } from "./settingsHydration";
import {
  areSnapshotsEqual,
  clearRecoveryMarker,
  decideStartupRecovery,
  hasRecoveryMarker,
  markBrowserFallback,
  persistBrowserCopyToSqlite,
  restoreSqliteCopyToBrowser,
  writeBrowserSnapshotAtomically,
  type PersistedEventSnapshot,
} from "./persistenceRecovery";
import { isCurrentWelcomeMediaCheck } from "./welcomeMediaCheck";
import {
  buildGuestQueueEntry,
  parseGuestRequestPayload,
} from "./guestRequestQueue";
import { usePersistentState } from "./hooks/usePersistentState";
import { nowClock, stripLegacyDemoCoupleNames, transposeKey } from "./utils";
import {
  exportWeddingKeepsakeJson,
  parseWeddingBackupJson,
} from "./utils/keepsakeExport";
import {
  DISPLAY_CHANGE_EVENT,
  TV_CLOSE_EVENT, // eslint-disable-line no-unused-vars
  TV_ENDED_EVENT, // eslint-disable-line no-unused-vars
  TV_ERROR_EVENT, // eslint-disable-line no-unused-vars
  TV_PROGRESS_EVENT, // eslint-disable-line no-unused-vars
  TV_READY_EVENT, // eslint-disable-line no-unused-vars
  TV_STATE_EVENT,
  TV_WELCOME_MEDIA_ERROR_EVENT, // eslint-disable-line no-unused-vars
  isTauriRuntime,
  type TvDisplayState,
  type TvEndedPayload,
  type TvErrorPayload,
  type TvProgressPayload,
  type TvQueueNotification,
  type TvSeekRequest,
  type TvWelcomeMediaErrorPayload,
} from "./tvDisplay";
import type {
  AppSettings,
  CoupleInfo,
  HistoryEntry,
  KaraokeFilter,
  QueueEntry,
  Song,
  Toast,
  ToastKind,
  ViewKey,
  WelcomeMediaStatus,
} from "./types";
import { SettingsView } from "./views/SettingsView";
import {
  inspectWelcomeMediaConfig,
  parseWelcomeMediaConfig,
} from "./welcomeMedia";
import {
  categorizeYouTubePlaybackError,
  createBackgroundKaraokeSearchController,
  hasYouTubeApiKey,
  invalidateYouTubeVideoValidation,
  isSongEligibleForKaraoke,
  mapYouTubePlayerErrorToFailureClass,
  mapYouTubePlayerErrorToStatus,
  searchYouTubeSongs,
  toYouTubeValidationState,
  type BackgroundKaraokeSearchController,
} from "./youtube";
import {
  classifyDisplayTopology,
  viKaraModeFromDisplayMode,
  type DisplayMode,
} from "./classifyDisplayTopology";
import { DesktopModeShell } from "./desktop/DesktopModeShell";

function getBrowserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function App() {
  const [view, setView] = useState<ViewKey>("karaoke");
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<KaraokeFilter>("Nhạc cưới");
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [currentQueueEntryId, setCurrentQueueEntryId] = useState<string | null>(null);
  const [playbackSessionId, setPlaybackSessionId] = useState(0);
  const playbackSessionRef = useRef(playbackSessionId);
  const [currentSinger, setCurrentSinger] = useState("Sân khấu chính");
  const [time, setTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [pitch, setPitch] = useState(0);
  const [muted, setMuted] = useState(false);
  const lastNonZeroVolumeRef = useRef(DEFAULT_SETTINGS.bgVolume);
  const [tvOpen, setTvOpen] = useState(false);
  const [externalTvOpen, setExternalTvOpen] = useState(false);
  const [tvFullscreen, setTvFullscreen] = useState(false);
  const [lastDisplaySyncAt, setLastDisplaySyncAt] = useState<string | null>(null);
  const [extPanel, setExtPanel] = useState<ExternalPanelKey>("catalog");
  const [externalDisplayAvailable, setExternalDisplayAvailable] = useState(false);
  const [displayMode, setDisplayMode] = useState<DisplayMode>("pc-screen-only");
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dbReady, setDbReady] = useState(false);
  const [databaseStatus, setDatabaseStatus] =
    useState<"checking" | "ready" | "error" | "browser" | "recovery-required">(
      () => (isTauriRuntime() ? "checking" : "browser")
    );
  const [recoverySqliteSnapshot, setRecoverySqliteSnapshot] = useState<DbSnapshot | null>(null);
  const [recoveryActionBusy, setRecoveryActionBusy] = useState(false);
  const [youtubeResults, setYoutubeResults] = useState<Song[]>([]);
  const [youtubeLoading, setYoutubeLoading] = useState(false);
  const [youtubeLoadingMore, setYoutubeLoadingMore] = useState(false);
  const [youtubeNextPageToken, setYoutubeNextPageToken] = useState<string | null>(null);
  const [youtubeLastQuery, setYoutubeLastQuery] = useState("");
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<TvSeekRequest | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [queueNotification, setQueueNotification] =
    useState<TvQueueNotification | null>(null);
  const [welcomeMediaStatus, setWelcomeMediaStatus] =
    useState<WelcomeMediaStatus>({ valid: false, checking: false });
  const [queue, setQueue] = usePersistentState<QueueEntry[]>("vikara.queue.v1", [], (stored) =>
    Array.isArray(stored)
      ? stored.filter((entry) => isSongEligibleForKaraoke(entry?.song))
      : []
  );
  const [history, setHistory] = usePersistentState<HistoryEntry[]>("vikara.history.v1", []);
  const [couple, setCouple] = usePersistentState<CoupleInfo>("vikara.couple.v1", DEFAULT_COUPLE, (stored) =>
    stripLegacyDemoCoupleNames({
      ...DEFAULT_COUPLE,
      ...stored,
    })
  );
  const [settings, setSettings] = usePersistentState<AppSettings>("vikara.settings.v1", DEFAULT_SETTINGS, (stored) => ({
    ...DEFAULT_SETTINGS,
    ...stored,
    welcomeMedia: parseWelcomeMediaConfig(stored?.welcomeMedia),
  }));
  const [tvConfig, setTvConfig] = usePersistentState<TvDisplayConfig>(
    "vikara.tvDisplay.v3",
    DEFAULT_TV_DISPLAY_CONFIG,
    normalizeTvDisplayConfig,
  );
  const [extDarkTheme, setExtDarkTheme] = usePersistentState<boolean>("vikara.extDarkTheme.v1", true);
  // QR Guest Request is optional: no QR initialization at startup.
  // State is set only when the operator starts the guest server in Settings.
  const [qrLanIp, setQrLanIp] = useState<string>("");
  const [qrPort, setQrPort] = useState<number>(14201);
  const handleQrServerChange = useCallback((lanIp: string, port: number) => {
    setQrLanIp(lanIp);
    if (port > 0) setQrPort(port);
  }, []);

  // Wrapper functions to accept Partial types from SettingsView
  const setTvConfigSafe = useCallback((patch: Partial<TvDisplayConfig>) => {
    setTvConfig({ ...tvConfig, ...patch });
  }, [tvConfig]);

  const setSettingsSafe = useCallback((patch: Partial<AppSettings>) => {
    pendingSettingsHydrationChangesRef.current = {
      ...pendingSettingsHydrationChangesRef.current,
      ...patch,
    };
    setSettings((current) => ({ ...current, ...patch }));
  }, [setSettings]);

  const toastId = useRef(0);
  const persistenceFailureNotifiedRef = useRef(false);
  const queueNoticeIdRef = useRef(0);
  const queueNoticeTimerRef = useRef<number | null>(null);
  const seekSeqRef = useRef(0);
  const searchControllerRef = useRef<BackgroundKaraokeSearchController | null>(null);
  if (!searchControllerRef.current) {
    searchControllerRef.current = createBackgroundKaraokeSearchController();
  }
  const lastPlaybackErrorKeyRef = useRef<string | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const tvDismissed = useRef(false);
  const externalTvWindowOpen = useRef(false);
  const tvFullscreenDesiredRef = useRef(true);
  const tvConfigRef = useRef<TvDisplayConfig>(DEFAULT_TV_DISPLAY_CONFIG);
  tvConfigRef.current = { ...DEFAULT_TV_DISPLAY_CONFIG, ...tvConfig };
  const requestDisplaySync = useRef<() => void>(() => { });
  const tvStateRef = useRef<TvDisplayState | null>(null);
  const endedPlaybackSessionRef = useRef<number | null>(null);
  const lastRecordedHistorySessionRef = useRef<number | null>(null);
  const tvActionsRef = useRef({
    onYouTubeTimeUpdate: (_time: number, _duration: number, _playbackSessionId?: number) => { },
    onYouTubeEnded: (_playbackSessionId?: number) => { },
    onYouTubeError: (_message: string, _code?: number, _videoId?: string, _playbackSessionId?: number) => { },
    onWelcomeMediaError: (_source: string, _reason: string) => { },
  });
  const lastNotifiedMediaErrorRef = useRef<string | null>(null);
  const failedWelcomeMediaKeyRef = useRef<string | null>(null);
  const welcomeMediaCheckRequestIdRef = useRef(0);
  const currentWelcomeMediaKeyRef = useRef<string | null>(null);
  const pendingSettingsHydrationChangesRef = useRef<Partial<AppSettings>>({});

  function beginPlaybackSession() {
    const nextSessionId = playbackSessionRef.current + 1;
    playbackSessionRef.current = nextSessionId;
    endedPlaybackSessionRef.current = null;
    setPlaybackSessionId(nextSessionId);
  }

  const appCouple: CoupleInfo = useMemo(
    () =>
      stripLegacyDemoCoupleNames({
        ...DEFAULT_COUPLE,
        ...couple,
        groom: couple.groom ?? "",
        bride: couple.bride ?? "",
      }),
    [couple]
  );

  const appSettings: AppSettings = useMemo(
    () => ({
      ...DEFAULT_SETTINGS,
      ...settings,
      welcomeMedia: parseWelcomeMediaConfig(settings.welcomeMedia),
    }),
    [settings]
  );
  const currentEventSnapshot: PersistedEventSnapshot = {
    couple: appCouple,
    settings: appSettings,
    queue,
    history,
  };
  const initialEventSnapshotRef = useRef<PersistedEventSnapshot | null>(null);
  if (initialEventSnapshotRef.current === null) {
    initialEventSnapshotRef.current = currentEventSnapshot;
  }
  const currentEventSnapshotRef = useRef(currentEventSnapshot);
  currentEventSnapshotRef.current = currentEventSnapshot;
  useEffect(() => {
    if (appSettings.bgVolume > 0) {
      lastNonZeroVolumeRef.current = appSettings.bgVolume;
    }
  }, [appSettings.bgVolume]);
  const shutdownSnapshotRef = useRef<(() => Promise<boolean>) | null>(null);
  shutdownSnapshotRef.current =
    dbReady && databaseStatus === "ready"
      ? () => saveSnapshot({ couple: appCouple, settings: appSettings, queue, history })
      : null;
  currentWelcomeMediaKeyRef.current = appSettings.welcomeMedia
    ? `${appSettings.welcomeMedia.storage}:${appSettings.welcomeMedia.source}:${appSettings.welcomeMedia.updatedAt}`
    : null;

  const notify = useCallback(
    (message: string, kind: ToastKind = "success") => {
      const id = toastId.current + 1;
      toastId.current = id;
      setToasts((current) => [...current, { id, message, kind }]);
      window.setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, 2800);
    },
    []
  );
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(
    () =>
      registerDatabaseShutdownFlush(async () => {
        const flush = shutdownSnapshotRef.current;
        if (!flush) return;
        const saved = await flush();
        if (!saved) {
          const storage = getBrowserStorage();
          const marked = storage ? markBrowserFallback(storage) : false;
          setDatabaseStatus("error");
          const message = marked
            ? "Không thể lưu dữ liệu cuối cùng vào SQLite; dữ liệu trình duyệt đã được đánh dấu để khôi phục. Ứng dụng vẫn mở để tránh mất thay đổi."
            : "Không thể lưu dữ liệu cuối cùng vào SQLite hoặc ghi dấu khôi phục; hãy xuất sao lưu và giữ ứng dụng mở.";
          notifyRef.current(message, "info");
          throw new Error("The final SQLite snapshot was not saved.");
        }
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const initialization = await initializeDatabase();
      if (cancelled) return;

      if (initialization.status === "error") {
        const storage = getBrowserStorage();
        const marked = storage ? markBrowserFallback(storage) : false;
        setDatabaseStatus("error");
        notify(
          marked
            ? "SQLite chưa khả dụng. Dữ liệu đang được giữ trong trình duyệt; khi SQLite hoạt động lại, bạn sẽ được hỏi bản nào cần giữ. Hãy xuất sao lưu để dự phòng."
            : "SQLite chưa khả dụng và không thể ghi dấu khôi phục. Dữ liệu phiên này vẫn ở trình duyệt; hãy xuất sao lưu trước khi thoát.",
          "info"
        );
        return;
      }

      if (initialization.status === "unavailable") {
        setDatabaseStatus("browser");
        setDbReady(true);
        return;
      }

      const snapshot = initialization.snapshot;
      const storage = getBrowserStorage();
      const hasMarker = storage ? hasRecoveryMarker(storage) : false;
      const localDataChangedDuringStartup = initialEventSnapshotRef.current !== null &&
        !areSnapshotsEqual(initialEventSnapshotRef.current, currentEventSnapshotRef.current);
      const recoveryDecision = decideStartupRecovery(
        "ready",
        hasMarker,
        localDataChangedDuringStartup,
      );

      if (recoveryDecision === "recovery-required") {
        setRecoverySqliteSnapshot(snapshot);
        setDatabaseStatus("recovery-required");
        setDbReady(true);
        notify(
          "SQLite đã kết nối lại. Dữ liệu đang dùng chưa bị thay thế; hãy xuất sao lưu nếu cần rồi chọn bản trình duyệt hoặc SQLite trong Cài đặt.",
          "info"
        );
        return;
      }

      if (snapshot) {
        setQueue(
          snapshot.queue.filter((entry) => isSongEligibleForKaraoke(entry.song))
        );
        setCouple(stripLegacyDemoCoupleNames(snapshot.couple));
        setSettings(mergePersistedSettingsWithPendingChanges(
          snapshot.settings,
          pendingSettingsHydrationChangesRef.current,
        ));
        setHistory(snapshot.history);
      }
      setDatabaseStatus("ready");
      setDbReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  async function keepBrowserRecoveryCopy() {
    if (recoveryActionBusy) return;
    if (!window.confirm("Giữ dữ liệu đang dùng trong trình duyệt và ghi đè bản SQLite bằng bản này? Hãy tải sao lưu trước nếu muốn giữ cả hai bản.")) return;
    const storage = getBrowserStorage();
    if (!storage) {
      notify("Không thể truy cập bộ nhớ trình duyệt để xác nhận khôi phục. Hãy xuất sao lưu dữ liệu.", "info");
      return;
    }

    setRecoveryActionBusy(true);
    const browserSnapshot = currentEventSnapshotRef.current;
    try {
      if (!writeBrowserSnapshotAtomically(storage, browserSnapshot)) {
        notify("Không thể lưu bản đang dùng vào bộ nhớ trình duyệt; SQLite chưa bị thay đổi.", "info");
        return;
      }
      const result = await persistBrowserCopyToSqlite(
        storage,
        browserSnapshot,
        saveSnapshot,
        () => currentEventSnapshotRef.current,
      );
      if (result === "saved") {
        setRecoverySqliteSnapshot(null);
        setDatabaseStatus("ready");
        setDbReady(true);
        notify("Đã giữ bản trình duyệt và đồng bộ dữ liệu vào SQLite.", "success");
      } else if (result === "marker-failed") {
        setRecoverySqliteSnapshot(browserSnapshot);
        notify("Dữ liệu đã được ghi vào SQLite, nhưng không thể xóa dấu khôi phục. Hãy tải sao lưu và thử lại.", "info");
      } else {
        notify("Không thể lưu bản trình duyệt vào SQLite; hai bản vẫn được giữ nguyên.", "info");
      }
    } finally {
      setRecoveryActionBusy(false);
    }
  }

  function useSqliteRecoveryCopy() {
    if (recoveryActionBusy || !recoverySqliteSnapshot) return;
    if (!window.confirm("Dùng bản SQLite để thay thế dữ liệu đang dùng trong trình duyệt? Hãy tải sao lưu trước nếu muốn giữ bản hiện tại.")) return;
    const storage = getBrowserStorage();
    if (!storage || !restoreSqliteCopyToBrowser(storage, recoverySqliteSnapshot)) {
      notify("Không thể thay thế dữ liệu trình duyệt; bản SQLite và dữ liệu đang dùng chưa bị thay đổi.", "info");
      return;
    }

    const snapshot = recoverySqliteSnapshot;
    pendingSettingsHydrationChangesRef.current = {};
    setCouple(stripLegacyDemoCoupleNames(snapshot.couple));
    setSettings({
      ...DEFAULT_SETTINGS,
      ...snapshot.settings,
      welcomeMedia: parseWelcomeMediaConfig(snapshot.settings.welcomeMedia),
    });
    setQueue(snapshot.queue.filter((entry) => isSongEligibleForKaraoke(entry.song)));
    setHistory(snapshot.history);
    setRecoverySqliteSnapshot(null);
    setDatabaseStatus("ready");
    setDbReady(true);
    notify("Đã chọn bản SQLite và thay thế dữ liệu trình duyệt.", "success");
  }

  useEffect(() => {
    if (!dbReady || databaseStatus !== "ready") return;

    const timer = window.setTimeout(() => {
      void saveSnapshot({
        couple: appCouple,
        settings: appSettings,
        queue,
        history,
      }).then((saved) => {
        if (saved) {
          persistenceFailureNotifiedRef.current = false;
        } else {
          const storage = getBrowserStorage();
          const marked = storage ? markBrowserFallback(storage) : false;
          setDatabaseStatus("error");
          if (!persistenceFailureNotifiedRef.current) {
            persistenceFailureNotifiedRef.current = true;
            notify(
              marked
                ? "SQLite không lưu được thay đổi. Dữ liệu hiện tại được giữ trong trình duyệt và sẽ yêu cầu khôi phục khi kết nối lại. Hãy xuất sao lưu trước khi thoát."
                : "SQLite không lưu được thay đổi và không thể ghi dấu khôi phục. Hãy xuất sao lưu trước khi thoát.",
              "info",
            );
          }
        }
      });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    dbReady,
    databaseStatus,
    appCouple,
    appSettings,
    queue,
    history,
    notify,
  ]);

  const verifyWelcomeMedia = useCallback(
    async (notifyOnFailure = true, allowRetryAfterFailure = false) => {
      const configured = appSettings.welcomeMedia;
      const requestId = welcomeMediaCheckRequestIdRef.current + 1;
      welcomeMediaCheckRequestIdRef.current = requestId;
      const configKey = configured
        ? `${configured.storage}:${configured.source}:${configured.updatedAt}`
        : null;
      if (!configured) {
        lastNotifiedMediaErrorRef.current = null;
        failedWelcomeMediaKeyRef.current = null;
        setWelcomeMediaStatus({ valid: false, checking: false });
        return;
      }

      const currentConfigKey = configKey!;
      // A video that already failed at runtime is not retried automatically.
      // It is retried only after a manual re-check or when the saved config changes.
      if (failedWelcomeMediaKeyRef.current === currentConfigKey) {
        if (!allowRetryAfterFailure) {
          setWelcomeMediaStatus({
            valid: false,
            checking: false,
            errorCode: "PLAYBACK_FAILED",
            errorMessage:
              "Video chào mừng đã gặp lỗi phát. Bấm Kiểm tra lại để thử phát lại.",
          });
          return;
        }
        failedWelcomeMediaKeyRef.current = null;
      }

      setWelcomeMediaStatus((prev) => ({ ...prev, checking: true }));
      const status = await inspectWelcomeMediaConfig(configured);
      if (!isCurrentWelcomeMediaCheck(
        requestId,
        welcomeMediaCheckRequestIdRef.current,
        currentConfigKey,
        currentWelcomeMediaKeyRef.current,
      )) return;
      setWelcomeMediaStatus(status);

      const errorKey = `${configured.storage}:${configured.source}:${configured.updatedAt}:${status.errorCode ?? ""}`;
      if (status.valid) {
        lastNotifiedMediaErrorRef.current = null;
        failedWelcomeMediaKeyRef.current = null;
      } else if (notifyOnFailure && lastNotifiedMediaErrorRef.current !== errorKey) {
        lastNotifiedMediaErrorRef.current = errorKey;
        notify(
          "Video chào mừng không khả dụng — TV đang dùng màn hình chào mặc định.",
          "info"
        );
      }
    },
    [appSettings.welcomeMedia, notify]
  );

  useEffect(() => {
    void verifyWelcomeMedia(true);
  }, [verifyWelcomeMedia]);

  // Re-verify configured local video whenever TV returns to Welcome/Idle
  useEffect(() => {
    if (!currentSong && appSettings.welcomeMedia) {
      void verifyWelcomeMedia(true);
    }
  }, [currentSong, appSettings.welcomeMedia, verifyWelcomeMedia]);

  const handleWelcomeMediaError = useCallback(
    (source: string, reason: string) => {
      const configured = appSettings.welcomeMedia;
      if (!configured || configured.source !== source) return;
      welcomeMediaCheckRequestIdRef.current += 1;
      failedWelcomeMediaKeyRef.current = `${configured.storage}:${configured.source}:${configured.updatedAt}`;
      const errorKey = `${configured.storage}:${configured.source}:${configured.updatedAt}:PLAYBACK_FAILED`;
      setWelcomeMediaStatus({
        valid: false,
        checking: false,
        errorCode: "PLAYBACK_FAILED",
        errorMessage: reason,
      });
      if (lastNotifiedMediaErrorRef.current !== errorKey) {
        lastNotifiedMediaErrorRef.current = errorKey;
        notify(
          "Video chào mừng không thể phát — TV đã tự động chuyển về màn hình chào mặc định.",
          "info"
        );
      }
    },
    [appSettings.welcomeMedia, notify]
  );

  const welcomeMediaAvailable = Boolean(
    appSettings.welcomeMedia && welcomeMediaStatus.valid
  );

  tvStateRef.current = {
    song: currentSong,
    playbackSessionId,
    time,
    isPlaying,
    volume: appSettings.bgVolume,
    muted,
    seekRequest,
    queue,
    couple: appCouple,
    pitch,
    welcomeMedia: appSettings.welcomeMedia,
    welcomeMediaAvailable,
    darkTheme: extDarkTheme,
    queueNotification,
    qrLanIp,
    qrPort,
  };

  const recordSongToHistory = useCallback(
    (song: Song | null, singer: string, currentPitch: number) => {
      if (!song) return;
      const sessionId = playbackSessionRef.current;
      if (
        !shouldRecordPlaybackHistory(
          sessionId,
          lastRecordedHistorySessionRef.current,
          true,
        )
      ) return;
      lastRecordedHistorySessionRef.current = sessionId;
      const entry: HistoryEntry = {
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        songId: song.id,
        title: song.title,
        artist: song.artist,
        singer: singer || "Sân khấu chính",
        sungAt: nowClock(),
        songKey: transposeKey(song.key, currentPitch),
      };
      setHistory((current) => [entry, ...current]);
    },
    [setHistory]
  );

  function advanceSong(manual: boolean) {
    const decision = decideQueueAdvance(
      queue,
      (entry) => isSongEligibleForKaraoke(entry.song),
      manual,
    );

    if (decision.type === "preserve-current") {
      notify("Hàng chờ đang trống — hãy thêm bài hát mới", "info");
      return;
    }

    if (currentSong) recordSongToHistory(currentSong, currentSinger, pitch);

    if (decision.type === "finish-current") {
      if (queue.length > 0) setQueue([]);
      setCurrentSong(null);
      beginPlaybackSession();
      setCurrentQueueEntryId(null);
      setTime(0);
      setIsPlaying(false);
      return;
    }

    const next = decision.entry;
    setQueue((current) => current.slice(decision.index + 1));
    lastPlaybackErrorKeyRef.current = null;
    setCurrentSong(next.song);
    beginPlaybackSession();
    setCurrentQueueEntryId(next.id);
    setCurrentSinger(next.requestedBy);
    setTime(0);
    if (!appSettings.keepPitch) setPitch(0);
    setIsPlaying(true);
    if (manual) notify(`Đang phát: ${next.song.title}`, "music");
  }

  const handleSeek = useCallback((nextTime: number) => {
    const clamped = Math.max(0, Math.floor(nextTime));
    setTime(clamped);
    seekSeqRef.current += 1;
    setSeekRequest({ time: clamped, seq: seekSeqRef.current });
  }, []);

  const handleYouTubeTimeUpdate = useCallback(
    (nextTime: number, duration: number, updateSessionId = playbackSessionRef.current) => {
      if (updateSessionId !== playbackSessionRef.current) return;
      setTime(nextTime);
      if (duration > 0) {
        setCurrentSong((current) => {
          if (!current || !current.youtubeVideoId || current.duration === duration) {
            return current;
          }
          return { ...current, duration };
        });
      }
    },
    []
  );

  const handleYouTubeEnded = useCallback(
    (endedSessionId = playbackSessionRef.current) => {
      if (!shouldHandlePlaybackEnded(endedSessionId, playbackSessionRef.current, endedPlaybackSessionRef.current)) return;
      endedPlaybackSessionRef.current = endedSessionId;
      if (appSettings.autoNext) {
        advanceSong(false);
      } else {
        if (currentSong) recordSongToHistory(currentSong, currentSinger, pitch);
        setCurrentSong(null);
        beginPlaybackSession();
        setCurrentQueueEntryId(null);
        setTime(0);
        setIsPlaying(false);
      }
    },
    [
      appSettings.autoNext,
      currentSong,
      currentQueueEntryId,
      currentSinger,
      pitch,
      queue,
    ]
  );

  const handleYouTubeError = useCallback(
    (message: string, code?: number, failedVideoId?: string, errorSessionId?: number) => {
      if (
        errorSessionId !== undefined &&
        !shouldHandlePlaybackError(errorSessionId, playbackSessionRef.current)
      ) return;
      const targetVideoId = failedVideoId ?? currentSong?.youtubeVideoId;
      const mappedStatus = mapYouTubePlayerErrorToStatus(code);
      const failureClass = mapYouTubePlayerErrorToFailureClass(code);
      const category = categorizeYouTubePlaybackError(code);
      const instanceKey = `${currentQueueEntryId ?? "direct"}:${targetVideoId ?? "unknown"}:${mappedStatus}`;
      if (lastPlaybackErrorKeyRef.current === instanceKey) {
        return;
      }
      lastPlaybackErrorKeyRef.current = instanceKey;

      const validatedAt = new Date().toISOString();
      if (targetVideoId) {
        invalidateYouTubeVideoValidation(
          targetVideoId,
          mappedStatus,
          message,
          failureClass
        );
        // Immediately remove the failed video from selectable search results.
        setYoutubeResults((current) =>
          current.filter((item) => item.youtubeVideoId !== targetVideoId)
        );
      }

      console.warn(
        `[YouTubeEligibility] Playback failed (${failureClass}, code=${code ?? "unknown"}, videoId=${targetVideoId ?? "unknown"}): ${message}`
      );

      const isActiveSong =
        !targetVideoId || currentSong?.youtubeVideoId === targetVideoId;

      // Mark playback attempt as failed without auto-substituting another video,
      // without silently changing the selected song, and while preserving queue integrity.
      // Guest TV (TvOverlay) checks isSongEligibleForKaraoke(song) and cleanly unmounts the player.
      if (isActiveSong) {
        setIsPlaying(false);
        const nextValidationState = toYouTubeValidationState({
          status: mappedStatus,
          iframeVerified: false,
          failureClass,
          needsRevalidation: true,
        });
        setCurrentSong((current) =>
          current && (!targetVideoId || current.youtubeVideoId === targetVideoId)
            ? {
                ...current,
                youtubeValidationStatus: mappedStatus,
                youtubeValidationState: nextValidationState,
                youtubeFailureClass: failureClass,
                youtubeIframeVerified: false,
                youtubeValidationReason: message,
                youtubeValidatedAt: validatedAt,
                youtubeNeedsRevalidation: true,
              }
            : current
        );
      }

      // Concise operator-only diagnostic (never shown on guest TV display).
      const operatorDiagnostic =
        category === "EMBEDDING_RESTRICTED"
          ? "Video không đủ điều kiện phát nhúng trên trình phát tích hợp."
          : category === "UNAVAILABLE"
            ? "Video không còn khả dụng."
            : "Sự cố kỹ thuật tạm thời khi phát video.";
      notify(`[Điều khiển] ${operatorDiagnostic} Hàng chờ được giữ nguyên.`, "info");
    },
    [currentQueueEntryId, currentSong?.youtubeVideoId, notify]
  );

  const handleSearchYouTube = useCallback(
    async (queryOverride?: string) => {
      const targetQuery = (queryOverride ?? searchQuery).trim();
      const controller = searchControllerRef.current!;

      if (!targetQuery) {
        controller.cancel();
        setYoutubeResults([]);
        setYoutubeNextPageToken(null);
        setYoutubeLastQuery("");
        setYoutubeError(null);
        setYoutubeLoading(false);
        return;
      }

      setYoutubeLoading(true);
      setYoutubeLoadingMore(false);
      setYoutubeError(null);

      const outcome = await controller.search({
        query: targetQuery,
        karaokeOnly: appSettings.youtubeKaraokeOnly,
        maxResults: 25,
        onPartialResult: (partial) => {
          const eligible = partial.songs.filter((s) => isSongEligibleForKaraoke(s));
          if (eligible.length === 0) return;
          setYoutubeResults((prev) => {
            if (
              prev.length === eligible.length &&
              prev.every((item, idx) => item.id === eligible[idx].id)
            ) {
              return prev;
            }
            return eligible;
          });
          setYoutubeNextPageToken(partial.nextPageToken ?? null);
          setYoutubeLastQuery(targetQuery);
          setYoutubeLoading(false);
        },
      });

      if (outcome.status === "superseded") return;

      if (outcome.status === "completed") {
        const eligible = outcome.result.songs.filter((s) =>
          isSongEligibleForKaraoke(s),
        );
        setYoutubeResults(eligible);
        setYoutubeNextPageToken(outcome.result.nextPageToken ?? null);
        setYoutubeLastQuery(targetQuery);
        setYoutubeLoading(false);
        return;
      }

      setYoutubeResults([]);
      setYoutubeNextPageToken(null);
      setYoutubeLastQuery(targetQuery);
      const msg =
        outcome.error instanceof Error
          ? outcome.error.message
          : "Dịch vụ tìm kiếm Karaoke tạm thời gián đoạn. Vui lòng thử lại sau.";
      setYoutubeError(msg);
      setYoutubeLoading(false);
    },
    [searchQuery, appSettings.youtubeKaraokeOnly]
  );

  // Auto-load initial YouTube Karaoke wedding suggestions on startup when API key is present
  const initialSuggestionsLoadedRef = useRef(false);
  useEffect(() => {
    if (initialSuggestionsLoadedRef.current || !hasYouTubeApiKey()) return;
    initialSuggestionsLoadedRef.current = true;
    void handleSearchYouTube("nhạc đám cưới");
  }, [handleSearchYouTube]);

  const handleLoadMoreYouTube = useCallback(async () => {
    if (!youtubeNextPageToken || !youtubeLastQuery || youtubeLoadingMore) return;
    const jobSnapshot = searchControllerRef.current!.getLatestJobId();
    setYoutubeLoadingMore(true);
    try {
      const result = await searchYouTubeSongs({
        query: youtubeLastQuery,
        karaokeOnly: appSettings.youtubeKaraokeOnly,
        maxResults: 25,
        pageToken: youtubeNextPageToken,
      });
      if (jobSnapshot !== searchControllerRef.current!.getLatestJobId()) return;
      setYoutubeResults((current) => {
        const seen = new Set(current.map((s) => s.id));
        const extra = result.songs.filter(
          (s) => isSongEligibleForKaraoke(s) && !seen.has(s.id)
        );
        return [...current, ...extra];
      });
      setYoutubeNextPageToken(result.nextPageToken ?? null);
    } catch (error) {
      if (jobSnapshot !== searchControllerRef.current!.getLatestJobId()) return;
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể tải thêm kết quả lúc này.";
      notify(msg, "info");
    } finally {
      if (jobSnapshot === searchControllerRef.current!.getLatestJobId()) {
        setYoutubeLoadingMore(false);
      }
    }
  }, [youtubeNextPageToken, youtubeLastQuery, youtubeLoadingMore, appSettings.youtubeKaraokeOnly, notify]);

  tvActionsRef.current = {
    onYouTubeTimeUpdate: handleYouTubeTimeUpdate,
    onYouTubeEnded: handleYouTubeEnded,
    onYouTubeError: handleYouTubeError,
    onWelcomeMediaError: handleWelcomeMediaError,
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    void Promise.all([
      listen<TvProgressPayload>(TV_PROGRESS_EVENT, ({ payload }) => {
        if (Number.isInteger(payload.playbackSessionId)) {
          tvActionsRef.current.onYouTubeTimeUpdate(
            payload.time,
            payload.duration,
            payload.playbackSessionId
          );
        }
      }),
      listen<TvEndedPayload>(TV_ENDED_EVENT, ({ payload }) => {
        if (payload && Number.isInteger(payload.playbackSessionId)) {
          tvActionsRef.current.onYouTubeEnded(payload.playbackSessionId);
        }
      }),
      listen<TvErrorPayload>(TV_ERROR_EVENT, ({ payload }) => {
        if (!payload || !Number.isInteger(payload.playbackSessionId)) return;
        tvActionsRef.current.onYouTubeError(
          payload.message,
          payload.code,
          payload.videoId,
          payload.playbackSessionId,
        );
      }),
      listen<TvWelcomeMediaErrorPayload>(
        TV_WELCOME_MEDIA_ERROR_EVENT,
        ({ payload }) => {
          tvActionsRef.current.onWelcomeMediaError(
            payload.source,
            payload.reason
          );
        }
      ),
      listen(TV_READY_EVENT, () => {
        externalTvWindowOpen.current = true;
        setExternalTvOpen(true);
        if (tvStateRef.current) {
          void emitTo("tv-display", TV_STATE_EVENT, tvStateRef.current).catch(
            () => undefined
          );
        }
      }),
      listen(TV_CLOSE_EVENT, () => {
        // Only fired when a person closes the TV (button / Esc), not on unplug.
        tvDismissed.current = true;
        externalTvWindowOpen.current = false;
        setExternalTvOpen(false);
        setTvOpen(false);
      }),
      listen("vikara-guest-request", (e) => {
        // Add request to the same queue automatically (Auto Accept).
        // New entries go to the end so the current song and queue order are kept.
        const parsed = parseGuestRequestPayload(e.payload);
        if (!parsed) return;
        const probeEntry = buildGuestQueueEntry(parsed, []);
        if (!isSongEligibleForKaraoke(probeEntry.song)) {
          notify(
            `Yêu cầu QR "${parsed.title}" đã bỏ qua vì video không khả dụng.`,
            "info",
          );
          return;
        }
        setQueue((current) => [
          ...current,
          buildGuestQueueEntry(parsed, current),
        ]);
        notify(`${parsed.title} đã được thêm vào hàng chờ tự động`, "plus");
      }),
    ]).then((stops) => {
      if (cancelled) stops.forEach((stop) => stop());
      else unlisteners.push(...stops);
    });

    return () => {
      cancelled = true;
      unlisteners.forEach((stop) => stop());
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let cancelled = false;
    let checking = false;
    let pendingCheck = false;
    let hasScanned = false;
    let lastPresentationMode: "Desktop" | "ExternalTV" = "Desktop";
    let lastDisplaysKey = "";
    let settleTimers: number[] = [];
    let stopDisplayChangeListener: (() => void) | undefined;

    const markExternalOpen = (open: boolean) => {
      externalTvWindowOpen.current = open;
      setExternalTvOpen(open);
      if (open) {
        setTvOpen(false);
      }
    };

    const syncExternalDisplay = async () => {
      if (cancelled) return;
      if (checking) {
        pendingCheck = true;
        return;
      }
      checking = true;
      try {
        const config = tvConfigRef.current;
        const scan = await scanDisplays(config.mainMonitorId);
        if (cancelled) return;
        setLastDisplaySyncAt(new Date().toISOString());

        const displaysKey = JSON.stringify(scan.displays);
        if (displaysKey !== lastDisplaysKey) {
          lastDisplaysKey = displaysKey;
          setDisplays(scan.displays);
        }

        const mode = classifyDisplayTopology(scan);
        const viKaraMode = viKaraModeFromDisplayMode(mode);
        const monitor = viKaraMode === "ExternalTV" ? scan.target : null;
        const firstScan = !hasScanned;
        const wasExternal = lastPresentationMode === "ExternalTV";
        hasScanned = true;
        lastPresentationMode = monitor ? "ExternalTV" : "Desktop";

        // --- Desktop Mode (PC screen only, Duplicate, Second screen only,
        // HDMI/DP disconnected, or unavailable): close any external TV window
        // immediately and switch to Desktop Mode while preserving playback state.
        if (!monitor) {
          const hidden = await hideTvWindow();
          if (cancelled) return;
          if (externalTvWindowOpen.current) markExternalOpen(false);
          setTvFullscreen(false);
          setDisplayMode(mode);
          setExternalDisplayAvailable(false);
          tvDismissed.current = false;
          if ((hidden || wasExternal) && !firstScan) {
            const reason =
              mode === "duplicate"
                ? "Đang ở chế độ Nhân đôi màn hình — chuyển sang Chế độ máy tính"
                : mode === "second-screen-only"
                  ? "Chỉ hiển thị màn hình thứ hai — chuyển sang Chế độ máy tính"
                  : mode === "pc-screen-only"
                    ? "Chỉ hiển thị màn hình máy tính — chuyển sang Chế độ máy tính"
                    : "Đã ngắt kết nối màn hình ngoài — chuyển sang Chế độ máy tính";
            notify(reason, "info");
          }
          return;
        }

        // Entering Extend mode from Desktop Mode (e.g., Win+P -> Extend or HDMI
        // reconnected): always allow automatic switch to External / TV Mode.
        if (!wasExternal) {
          tvDismissed.current = false;
        }

        // --- TV window already exists: make sure it is still on the TV and
        // matches its resolution (screens get rearranged on re-plug).
        const existing = await getTvWindow();
        if (existing) {
          if (await needsPlacement(existing, monitor)) {
            await placeOnMonitor(existing, monitor, tvFullscreenDesiredRef.current);
          }
          const isFs = await getTvWindowFullscreen();
          if (!cancelled) {
            setTvFullscreen(isFs);
            setDisplayMode(mode);
            setExternalDisplayAvailable(true);
            if (!externalTvWindowOpen.current) markExternalOpen(true);
          }
          return;
        }

        // --- Extend mode active, but TV window is not yet open.
        if (tvDismissed.current || !config.autoOpen) {
          if (externalTvWindowOpen.current) markExternalOpen(false);
          setTvFullscreen(false);
          setDisplayMode(mode);
          setExternalDisplayAvailable(true);
          return;
        }

        // Open the TV window first so local playback continues uninterrupted
        // until the external TV window is ready to take over at the exact time.
        await openTvWindow(monitor);
        if (cancelled) return;
        if (!tvFullscreenDesiredRef.current) {
          await setTvWindowFullscreen(false);
        }
        const isFs = await getTvWindowFullscreen();
        if (cancelled) return;
        setTvFullscreen(isFs);
        markExternalOpen(true);
        setDisplayMode(mode);
        setExternalDisplayAvailable(true);
        if (tvStateRef.current) {
          void emitTo("tv-display", TV_STATE_EVENT, tvStateRef.current).catch(
            () => undefined
          );
        }
        if (!firstScan) {
          notify("Đã phát hiện chế độ Mở rộng — tự động chuyển sang Màn hình TV", "success");
        }
      } catch (error) {
        console.warn("Could not detect external displays:", error);
      } finally {
        checking = false;
        if (pendingCheck && !cancelled) {
          pendingCheck = false;
          queueMicrotask(() => void syncExternalDisplay());
        }
      }
    };

    // Display changes arrive while Windows is still re-arranging screens,
    // so re-check a few times until the topology settles.
    const scheduleSettledSync = () => {
      settleTimers.forEach((timer) => window.clearTimeout(timer));
      settleTimers = DISPLAY_SETTLE_DELAYS_MS.map((delay) =>
        window.setTimeout(() => void syncExternalDisplay(), delay)
      );
    };
    requestDisplaySync.current = scheduleSettledSync;

    void syncExternalDisplay();
    void listen(DISPLAY_CHANGE_EVENT, scheduleSettledSync).then(
      (stopListening) => {
        if (cancelled) stopListening();
        else stopDisplayChangeListener = stopListening;
      }
    );

    const restoreTvIfNeeded = () => {
      void syncExternalDisplay().then(() => {
        if (externalTvWindowOpen.current && tvStateRef.current) {
          void emitTo("tv-display", TV_STATE_EVENT, tvStateRef.current).catch(
            () => undefined
          );
        }
      });
    };

    const onVisibilityChange = () => {
      if (!document.hidden) restoreTvIfNeeded();
    };
    const onFocus = () => {
      if (!document.hidden) restoreTvIfNeeded();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);

    const timer = window.setInterval(() => {
      // Avoid mis-detecting monitors while the main window is minimized.
      if (!document.hidden) void syncExternalDisplay();
    }, DISPLAY_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      requestDisplaySync.current = () => { };
      settleTimers.forEach((settleTimer) => window.clearTimeout(settleTimer));
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
      stopDisplayChangeListener?.();
    };
  }, [notify]);

  // Re-place the TV window right away when the user picks another screen.
  useEffect(() => {
    requestDisplaySync.current();
  }, [tvConfig.mainMonitorId, tvConfig.autoOpen]);

  useEffect(() => {
    if (!isTauriRuntime() || !externalTvOpen || !externalTvWindowOpen.current) {
      return;
    }
    // Progress has its own TV_PROGRESS_EVENT path. Avoid echoing the full TV state
    // back to the display on every playback tick; the latest time is included on
    // the next actual state/control update via tvStateRef.
    void emitTo("tv-display", TV_STATE_EVENT, tvStateRef.current).catch(
      () => undefined
    );
  }, [
    externalTvOpen,
    currentSong,
    playbackSessionId,
    currentSinger,
    isPlaying,
    appSettings.bgVolume,
    muted,
    seekRequest,
    queue,
    appCouple,
    pitch,
    appSettings.welcomeMedia,
    welcomeMediaAvailable,
    extDarkTheme,
    queueNotification,
    qrLanIp,
    qrPort,
  ]);

  async function openTv() {
    if (appSettings.welcomeMedia) {
      void verifyWelcomeMedia(true);
    }
    if (isTauriRuntime()) {
      try {
        const scan = await scanDisplays(tvConfigRef.current.mainMonitorId);
        const mode = classifyDisplayTopology(scan);
        setDisplayMode(mode);
        const monitor =
          viKaraModeFromDisplayMode(mode) === "ExternalTV" ? scan.target : null;
        setExternalDisplayAvailable(Boolean(monitor));
        if (monitor) {
          // Creates the window, or moves an existing one back onto the TV.
          await openTvWindow(monitor);
          if (!tvFullscreenDesiredRef.current) {
            await setTvWindowFullscreen(false);
          }
          setTvFullscreen(await getTvWindowFullscreen());
          tvDismissed.current = false;
          externalTvWindowOpen.current = true;
          setExternalTvOpen(true);
          setTvOpen(false);
          return;
        }
      } catch (error) {
        console.warn("Could not open the external TV display:", error);
      }
    }

    notify(
      "Chưa kết nối màn hình ngoài ở chế độ Mở rộng (Extend) — đang dùng Chế độ máy tính.",
      "info"
    );
  }

  async function closeTv() {
    tvDismissed.current = true;
    externalTvWindowOpen.current = false;
    setExternalTvOpen(false);
    setTvOpen(false);
    setTvFullscreen(false);
    if (isTauriRuntime()) await closeTvWindow().catch(() => false);
  }

  async function reopenTv() {
    if (appSettings.welcomeMedia) {
      void verifyWelcomeMedia(true);
    }
    if (isTauriRuntime()) {
      try {
        const { target: monitor } = await scanDisplays(tvConfigRef.current.mainMonitorId);
        if (monitor) {
          await reopenTvWindow(monitor, tvFullscreenDesiredRef.current);
          setTvFullscreen(await getTvWindowFullscreen());
          tvDismissed.current = false;
          externalTvWindowOpen.current = true;
          setExternalTvOpen(true);
          setTvOpen(false);
          if (tvStateRef.current) {
            void emitTo("tv-display", TV_STATE_EVENT, tvStateRef.current).catch(
              () => undefined
            );
          }
          notify("Đã mở lại cửa sổ trình chiếu trên màn hình TV", "success");
          return;
        }
      } catch (error) {
        console.warn("Could not reopen external TV window:", error);
      }
    }

    setTvOpen(false);
    window.setTimeout(() => setTvOpen(true), 60);
    notify("Đã mở lại cửa sổ xem trước TV", "info");
  }

  async function handleSetTvFullscreen(fullscreen: boolean) {
    tvFullscreenDesiredRef.current = fullscreen;
    if (isTauriRuntime() && externalTvOpen) {
      const actual = await setTvWindowFullscreen(fullscreen);
      setTvFullscreen(actual);
      notify(
        actual
          ? "Đã bật toàn màn hình trên TV"
          : "Đã thoát chế độ toàn màn hình trên TV",
        "info"
      );
      return;
    }

    try {
      if (fullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else if (!fullscreen && document.fullscreenElement) {
        await document.exitFullscreen();
      }
      setTvFullscreen(Boolean(document.fullscreenElement));
    } catch {
      notify("Không thể thay đổi chế độ toàn màn hình lúc này.", "info");
    }
  }

  async function handleRefreshDisplays(): Promise<boolean | null> {
    if (!isTauriRuntime()) {
      setLastDisplaySyncAt(new Date().toISOString());
      notify("Chế độ trình duyệt chỉ hiển thị màn hình hiện tại.", "info");
      return null;
    }
    try {
      const scan = await scanDisplays(tvConfigRef.current.mainMonitorId);
      const mode = classifyDisplayTopology(scan);
      const hasValidExternal =
        viKaraModeFromDisplayMode(mode) === "ExternalTV" && Boolean(scan.target);
      setDisplays(scan.displays);
      setDisplayMode(mode);
      setExternalDisplayAvailable(hasValidExternal);
      setLastDisplaySyncAt(new Date().toISOString());
      if (externalTvWindowOpen.current) {
        setTvFullscreen(await getTvWindowFullscreen());
      }
      requestDisplaySync.current();
      notify(
        `Đã quét lại màn hình: phát hiện ${scan.displays.length} màn hình`,
        "success"
      );
      return hasValidExternal;
    } catch {
      notify("Không thể quét danh sách màn hình lúc này.", "info");
      return null;
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      await openTv();
    }
  }
function addToQueue(
  song: Song,
  requestedBy = "Sân khấu chính",
  note = "Chọn trực tiếp"
) {
  if (!isSongEligibleForKaraoke(song)) {
    console.warn("[YouTubeEligibility] Blocked ineligible song from entering queue:", song.id);
    return;
  }
  if (currentSong && song.id === currentSong.id) {
    notify("Bài hát này đang được phát trên sân khấu", "info");
    return;
  }
  if (queue.some((entry) => entry.song.id === song.id)) {
    notify(`"${song.title}" đã có trong hàng chờ`, "info");
    return;
  }
  const version = Math.max(0, ...queue.map((entry) => entry.version)) + 1;
  const nextPosition = queue.length + 1;
  setQueue((current) => [
    ...current,
    {
      id: `queue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      song,
      version,
      requestedBy,
      note,
    },
  ]);
  notify(`Đã thêm "${song.title}" vào hàng chờ (#${nextPosition})`, "plus");

  const noticeId = queueNoticeIdRef.current + 1;
  queueNoticeIdRef.current = noticeId;
  setQueueNotification({
    id: noticeId,
    title: song.title,
    requestedBy,
    position: nextPosition,
  });
  if (queueNoticeTimerRef.current !== null) {
    window.clearTimeout(queueNoticeTimerRef.current);
  }
  queueNoticeTimerRef.current = window.setTimeout(() => {
    setQueueNotification((current) =>
      current?.id === noticeId ? null : current
    );
    queueNoticeTimerRef.current = null;
  }, 4200);
}

function playSongNow(
  song: Song,
  singer = "Sân khấu chính"
) {
  if (!isSongEligibleForKaraoke(song)) {
    console.warn("[YouTubeEligibility] Blocked ineligible song from direct playback:", song.id);
    return;
  }
  if (currentSong?.id === song.id) {
    setIsPlaying((playing) => !playing);
    return;
  }
  if (currentSong && currentSong.id !== song.id) {
    recordSongToHistory(currentSong, currentSinger, pitch);
  }
  setQueue((current) => current.filter((item) => item.song.id !== song.id));
  lastPlaybackErrorKeyRef.current = null;
  setCurrentSong(song);
  beginPlaybackSession();
  setCurrentQueueEntryId(null);
  setCurrentSinger(singer);
  setTime(0);
  if (!appSettings.keepPitch) setPitch(0);
  setIsPlaying(true);
  notify(`Đang phát: ${song.title}`, "music");
}

function playFromQueue(id: string) {
  const entry = queue.find((item) => item.id === id);
  if (!entry) return;
  if (!isSongEligibleForKaraoke(entry.song)) {
    setQueue((current) => current.filter((item) => item.id !== id));
    return;
  }

  if (currentSong && currentSong.id !== entry.song.id) {
    recordSongToHistory(currentSong, currentSinger, pitch);
  }
  setQueue((current) => current.filter((item) => item.id !== id));
  lastPlaybackErrorKeyRef.current = null;
  setCurrentSong(entry.song);
  beginPlaybackSession();
  setCurrentQueueEntryId(entry.id);
  setCurrentSinger(entry.requestedBy);
  setTime(0);
  if (!appSettings.keepPitch) setPitch(0);
  setIsPlaying(true);
  notify(`Đang phát: ${entry.song.title}`, "music");
}

function restartCurrentSong() {
  if (!currentSong) return;
  beginPlaybackSession();
  handleSeek(0);
  setIsPlaying(true);
  notify(`Phát lại từ đầu: ${currentSong.title}`, "music");
}

function handleExportBackupJson() {
  exportWeddingKeepsakeJson({
    couple: appCouple,
    settings: appSettings,
    queue,
    history,
  });
  notify("Đã tải xuống tệp sao lưu sự kiện (.json)", "success");
}

function handleImportBackupJson(file: File) {
  if (!window.confirm("Khôi phục sẽ thay thế thông tin tiệc, cài đặt, hàng chờ và lịch sử hiện tại. Bạn đã sao lưu dữ liệu hiện tại và muốn tiếp tục?")) return;
  if (file.size > 10 * 1024 * 1024) {
    notify("Tệp sao lưu vượt quá giới hạn 10 MB", "info");
    return;
  }

  const reader = new FileReader();
  reader.onerror = () => notify("Không thể đọc tệp sao lưu", "info");
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      notify("Không thể đọc nội dung tệp sao lưu", "info");
      return;
    }
    const parsed = parseWeddingBackupJson(reader.result);
    if (!parsed) {
      notify("Tệp sao lưu không hợp lệ hoặc bị hỏng", "info");
      return;
    }
    if (databaseStatus === "checking" || databaseStatus === "error") {
      notify("Chưa thể xác nhận lưu trữ bền vững; dữ liệu hiện tại chưa bị thay đổi", "info");
      return;
    }

    const importedCouple = { ...DEFAULT_COUPLE, ...parsed.couple };
    const importedSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed.settings,
      welcomeMedia: parseWelcomeMediaConfig(parsed.settings.welcomeMedia),
    };
    const importedQueue = parsed.queue.filter((entry) =>
      isSongEligibleForKaraoke(entry.song)
    );
    const importedHistory = parsed.history;

    void (async () => {
      let markerStillNeedsResolution = false;
      try {
        const importedSnapshot: DbSnapshot = {
          couple: importedCouple,
          settings: importedSettings,
          queue: importedQueue,
          history: importedHistory,
        };
        if (databaseStatus === "ready") {
          const persisted = await saveSnapshot(importedSnapshot);
          if (!persisted) {
            notify("Không lưu được bản sao lưu vào SQLite; dữ liệu hiện tại chưa bị thay đổi", "info");
            return;
          }
        } else if (databaseStatus === "recovery-required") {
          const storage = getBrowserStorage();
          if (!storage) {
            notify("Không thể truy cập bộ nhớ trình duyệt để xác nhận khôi phục; dữ liệu hiện tại chưa bị thay đổi", "info");
            return;
          }
          if (!writeBrowserSnapshotAtomically(storage, importedSnapshot)) {
            notify("Không thể lưu bản sao lưu trong trình duyệt; các bản dữ liệu hiện tại chưa bị thay đổi", "info");
            return;
          }
          setCouple(importedCouple);
          setSettings(importedSettings);
          setQueue(importedQueue);
          setHistory(importedHistory);
          const persisted = await saveSnapshot(importedSnapshot);
          if (!persisted) {
            notify("Bản sao lưu được giữ trong trình duyệt nhưng chưa ghi được vào SQLite. Hãy chọn Giữ bản đang dùng để đồng bộ.", "info");
            return;
          }
          if (!clearRecoveryMarker(storage)) {
            setRecoverySqliteSnapshot(importedSnapshot);
            markerStillNeedsResolution = true;
          }
        } else {
          const storage = getBrowserStorage();
          if (!storage) {
            notify("Không thể truy cập bộ nhớ trình duyệt; dữ liệu hiện tại chưa bị thay đổi", "info");
            return;
          }
          const values = [
            ["vikara.couple.v1", importedCouple],
            ["vikara.settings.v1", importedSettings],
            ["vikara.queue.v1", importedQueue],
            ["vikara.history.v1", importedHistory],
          ] as const;
          const previous = values.map(([key]) => [key, storage.getItem(key)] as const);
          try {
            for (const [key, value] of values) {
              storage.setItem(key, JSON.stringify(value));
            }
          } catch {
            for (const [key, value] of previous) {
              try {
                if (value === null) storage.removeItem(key);
                else storage.setItem(key, value);
              } catch {
                // Best effort rollback; no imported state has been applied to React yet.
              }
            }
            notify("Không lưu được bản sao lưu trên trình duyệt; dữ liệu hiện tại chưa bị thay đổi", "info");
            return;
          }
        }
      } catch {
        notify("Không thể lưu bản sao lưu; dữ liệu hiện tại chưa bị thay đổi", "info");
        return;
      }

      setCouple(importedCouple);
      setSettings(importedSettings);
      setQueue(importedQueue);
      setHistory(importedHistory);
      if (databaseStatus === "recovery-required" && !markerStillNeedsResolution) {
        setRecoverySqliteSnapshot(null);
        setDatabaseStatus("ready");
        setDbReady(true);
      }
      if (markerStillNeedsResolution) {
        notify("Đã lưu bản sao lưu vào SQLite nhưng chưa xóa được dấu khôi phục. Hãy xuất sao lưu rồi xác nhận lại bản đang dùng.", "info");
      } else {
        notify("Đã khôi phục dữ liệu sự kiện và xác nhận lưu trữ", "success");
      }
    })();
  };
  reader.readAsText(file);
}

function removeQueue(id: string) {
  const entry = queue.find((item) => item.id === id);
  setQueue((current) => current.filter((item) => item.id !== id));
  if (entry) notify(`Đã xoá "${entry.song.title}" khỏi hàng chờ`, "info");
}

function clearQueue(confirmed = false) {
  if (queue.length === 0) return;
  if (!confirmed && !window.confirm(`Xoá toàn bộ ${queue.length} bài trong hàng chờ?`)) return;
  setQueue([]);
  notify("Đã xoá toàn bộ hàng chờ", "info");
}

function changeVolume(value: number) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  setSettingsSafe({ bgVolume: clamped });
  if (clamped > 0) {
    lastNonZeroVolumeRef.current = clamped;
    setMuted(false);
  }
}

function togglePlaybackMute() {
  if (muted) {
    if (appSettings.bgVolume === 0) {
      const restoreVolume = Math.max(1, lastNonZeroVolumeRef.current || 10);
      setSettingsSafe({ bgVolume: restoreVolume });
    }
    setMuted(false);
    return;
  }
  if (appSettings.bgVolume > 0) {
    lastNonZeroVolumeRef.current = appSettings.bgVolume;
  }
  setMuted(true);
}

function changePlaybackVolumeBy(delta: number) {
  changeVolume(appSettings.bgVolume + delta);
}

const tvActive = tvOpen || externalTvOpen;
const isExternalMode =
  externalDisplayAvailable &&
  viKaraModeFromDisplayMode(displayMode) === "ExternalTV";

function handleGlobalTogglePlay() {
  if (currentSong) {
    setIsPlaying((current) => !current);
  } else if (queue.length > 0) {
    advanceSong(true);
  }
}

useOperatorHotkeys({
  enabled: !historyOpen,
  onTogglePlay: handleGlobalTogglePlay,
  onNext: () => advanceSong(true),
  onRestart: restartCurrentSong,
  onToggleMute: togglePlaybackMute,
  onVolumeDelta: changePlaybackVolumeBy,
  onPitchDelta: (delta) => {
    setPitch((current) => Math.max(-6, Math.min(6, current + delta)));
  },
  onToggleTv: () => {
    if (tvActive) void closeTv();
    else void openTv();
  },
});

function handleReplayFromHistory(entry: HistoryEntry) {
  const existing =
    (currentSong?.id === entry.songId ? currentSong : null) ??
    youtubeResults.find((item) => item.id === entry.songId) ??
    queue.find((item) => item.song.id === entry.songId)?.song ??
    null;

  setHistoryOpen(false);
  setView("karaoke");

  if (existing && isSongEligibleForKaraoke(existing)) {
    playSongNow(existing, entry.singer);
    return;
  }

  const fallbackQuery = `${entry.title} ${entry.artist}`.trim();
  setExtPanel("catalog");
  setSearchQuery(fallbackQuery);
  void handleSearchYouTube(fallbackQuery);
  notify(`Đang tìm lại bài "${entry.title}"`, "info");
}

function handleClearHistory() {
  setHistory([]);
  notify("Đã xoá toàn bộ lịch sử biểu diễn", "info");
}

if (!isExternalMode) {
  return (
    <DesktopModeShell
      view={view}
      tab={extPanel}
      darkTheme={extDarkTheme}
      displayMode={displayMode}
      displays={displays}
      lastDisplaySyncAt={lastDisplaySyncAt}
      databaseStatus={databaseStatus}
      recoveryHasSqliteCopy={Boolean(recoverySqliteSnapshot)}
      onKeepBrowserData={() => void keepBrowserRecoveryCopy()}
      onUseSqliteData={useSqliteRecoveryCopy}
      recoveryActionBusy={recoveryActionBusy}
      tvConfig={tvConfig}
      settings={appSettings}
      couple={appCouple}
      welcomeMedia={appSettings.welcomeMedia}
      welcomeMediaAvailable={welcomeMediaAvailable}
      song={currentSong}
      currentSinger={currentSinger}
      queue={queue}
      history={history}
      historyOpen={historyOpen}
      toasts={toasts}
      time={time}
      playbackSessionId={playbackSessionId}
      isPlaying={isPlaying}
      muted={muted}
      seekRequest={seekRequest}
      query={searchQuery}
      filter={filter}
      youtubeResults={youtubeResults}
      youtubeLoading={youtubeLoading}
      youtubeLoadingMore={youtubeLoadingMore}
      youtubeHasMore={Boolean(youtubeNextPageToken)}
      youtubeHasSearched={Boolean(youtubeLastQuery)}
      youtubeError={youtubeError}
      onNavigateView={setView}
      onSelectTab={setExtPanel}
      onToggleTheme={() => setExtDarkTheme((dark) => !dark)}
      onFullscreen={() => void toggleFullscreen()}
      onOpenHistory={() => setHistoryOpen(true)}
      onCloseHistory={() => setHistoryOpen(false)}
      onReplayHistory={handleReplayFromHistory}
      onClearHistory={handleClearHistory}
      onQueryChange={setSearchQuery}
      onSearchYouTube={(q) => void handleSearchYouTube(q)}
      onLoadMoreYouTube={() => void handleLoadMoreYouTube()}
      onFilterChange={setFilter}
      onTogglePlay={() => setIsPlaying((current) => !current)}
      onNext={() => advanceSong(true)}
      onVolume={changeVolume}
      onVolumeStep={changePlaybackVolumeBy}
      onToggleMute={togglePlaybackMute}
      onSeek={handleSeek}
      onYouTubeTimeUpdate={handleYouTubeTimeUpdate}
      onYouTubeEnded={handleYouTubeEnded}
      onYouTubeError={handleYouTubeError}
      onWelcomeMediaError={handleWelcomeMediaError}
      onAdd={(song, requestedBy) => addToQueue(song, requestedBy)}
      onPlaySongNow={(song, singer) => playSongNow(song, singer)}
      onPlayFromQueue={playFromQueue}
      onReorderQueue={setQueue}
      onRemoveQueue={removeQueue}
      onClearQueue={clearQueue}
      onTvConfigChange={setTvConfigSafe}
      onSettingsChange={setSettingsSafe}
      onRefreshDisplays={() => handleRefreshDisplays()}
      onExportBackupJson={() => handleExportBackupJson()}
      onImportBackupJson={(file) => handleImportBackupJson(file)}
      notify={notify}
      qrLanIp={qrLanIp}
      qrPort={qrPort}
      onQrServerChange={handleQrServerChange}
    />
  );
}

const shellClassName = `app-shell ${extDarkTheme ? "app-shell--ext-dark" : "app-shell--ext-light"}${view !== "karaoke" ? " app-shell--settings-theme" : ""}`;

return (
  <div className={shellClassName}>
    <Sidebar
      view={view}
      externalPanel={extPanel}
      queueCount={queue.length}
      tvActive={tvActive}
      isExternalMode={isExternalMode}
      onSelectExternalPanel={(nextPanel) => {
        setView("karaoke");
        setExtPanel(nextPanel);
      }}
      onOpenTv={() => void openTv()}
      onNavigate={setView}
    />

    <div className="main-column">
      <main
        className={`workspace${view === "karaoke" ? " workspace--tv-ux" : ""}`}
        ref={workspaceRef}
      >
        {(view === "karaoke" || (isExternalMode && !tvActive)) && (
          <div hidden={view !== "karaoke"}>
          <TvControlWorkspace
            song={currentSong}
            currentSinger={currentSinger}
            queue={queue}
            historyCount={history.length}
            tvActive={tvActive}
            darkTheme={extDarkTheme}
            panel={extPanel}
            time={time}
            playbackSessionId={playbackSessionId}
            isPlaying={isPlaying}
            volume={appSettings.bgVolume}
            muted={muted}
            seekRequest={seekRequest}
            query={searchQuery}
            filter={filter}
            youtubeResults={youtubeResults}
            youtubeLoading={youtubeLoading}
            youtubeLoadingMore={youtubeLoadingMore}
            youtubeHasMore={Boolean(youtubeNextPageToken)}
            youtubeHasSearched={Boolean(youtubeLastQuery)}
            youtubeError={youtubeError}
            onSelectPanel={setExtPanel}
            onToggleTheme={() => setExtDarkTheme((dark) => !dark)}
            onQueryChange={setSearchQuery}
            onSearchYouTube={(q) => void handleSearchYouTube(q)}
            onLoadMoreYouTube={() => void handleLoadMoreYouTube()}
            onFilterChange={setFilter}
            onTogglePlay={() => setIsPlaying((current) => !current)}
            onNext={() => advanceSong(true)}
            onVolume={changeVolume}
            onToggleMute={togglePlaybackMute}
            onSeek={handleSeek}
            onYouTubeTimeUpdate={handleYouTubeTimeUpdate}
            onYouTubeEnded={handleYouTubeEnded}
            onYouTubeError={handleYouTubeError}
            onAdd={(song, requestedBy) => addToQueue(song, requestedBy)}
            onPlaySongNow={(song, singer) => playSongNow(song, singer)}
            onPlayFromQueue={playFromQueue}
            onReorderQueue={setQueue}
            onRemoveQueue={removeQueue}
            onClearQueue={clearQueue}
            onNavigate={setView}
            onOpenHistory={() => setHistoryOpen(true)}
            onOpenTv={() => void openTv()}
            onFullscreen={() => void toggleFullscreen()}
            onCloseTv={() => void closeTv()}
          />
          </div>
        )}

        {view === "settings" && (
          <SettingsView
            databaseStatus={databaseStatus}
            recoveryHasSqliteCopy={Boolean(recoverySqliteSnapshot)}
            recoveryActionBusy={recoveryActionBusy}
            onKeepBrowserData={() => void keepBrowserRecoveryCopy()}
            onUseSqliteData={useSqliteRecoveryCopy}
            settings={appSettings}
            queueCount={queue.length}
            historyCount={history.length}
            tvActive={tvActive}
            externalTvOpen={externalTvOpen}
            tvFullscreen={tvFullscreen}
            lastDisplaySyncAt={lastDisplaySyncAt}
            currentSong={currentSong}
            isPlaying={isPlaying}
            externalDisplayAvailable={externalDisplayAvailable}
            displays={displays}
            tvConfig={tvConfig}
            welcomeMediaStatus={welcomeMediaStatus}
            onTvConfigChange={setTvConfigSafe}
            onSettingsChange={setSettingsSafe}
            onRecheckWelcomeMedia={() => verifyWelcomeMedia(true, true)}
            onClearQueue={clearQueue}
            onOpenHistory={() => setHistoryOpen(true)}
            onExportBackupJson={() => handleExportBackupJson()}
            onImportBackupJson={(file) => handleImportBackupJson(file)}
            onOpenTv={() => void openTv()}
            onReopenTv={() => void reopenTv()}
            onCloseTv={() => void closeTv()}
            onSetTvFullscreen={(fullscreen) => handleSetTvFullscreen(fullscreen)}
            onRefreshDisplays={() => handleRefreshDisplays()}
            notify={notify}
            onQrServerChange={handleQrServerChange}
          />
        )}
      </main>
    </div>
    <HistoryModal
      open={historyOpen}
      history={history}
      onClose={() => setHistoryOpen(false)}
      onReplay={handleReplayFromHistory}
      onClearHistory={handleClearHistory}
    />
    <Toasts toasts={toasts} />
  </div>
);
}