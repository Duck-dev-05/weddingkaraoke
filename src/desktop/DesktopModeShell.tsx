import { useEffect, useState } from "react";
import type { DisplayMode } from "../classifyDisplayTopology";
import { HistoryModal } from "../components/HistoryModal";
import { Toasts } from "../components/Toasts";
import { QrCodeDisplay } from "../components/QrCodeDisplay";
import type { DisplayInfo, TvDisplayConfig } from "../externalDisplay";
import type { TvSeekRequest } from "../tvDisplay";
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
  WelcomeMediaConfig,
} from "../types";
import {
  DesktopKaraokePage,
  type DesktopLibraryTab,
} from "./DesktopKaraokePage";
import { DesktopSettingsPage } from "./DesktopSettingsPage";
import {
  DesktopTopNav,
  type DesktopPageKey,
  type DesktopSettingsSection,
} from "./DesktopTopNav";

interface DesktopModeShellProps {
  view: ViewKey;
  tab: DesktopLibraryTab;
  darkTheme: boolean;
  displayMode: DisplayMode;
  displays: DisplayInfo[];
  lastDisplaySyncAt: string | null;
  databaseStatus: "checking" | "ready" | "error" | "browser" | "recovery-required";
  recoveryHasSqliteCopy: boolean;
  recoveryActionBusy: boolean;
  onKeepBrowserData: () => void;
  onUseSqliteData: () => void;
  tvConfig: TvDisplayConfig;
  settings: AppSettings;
  couple: CoupleInfo;
  welcomeMedia: WelcomeMediaConfig | null;
  welcomeMediaAvailable: boolean;
  song: Song | null;
  currentSinger: string;
  queue: QueueEntry[];
  history: HistoryEntry[];
  historyOpen: boolean;
  toasts: Toast[];
  time: number;
  playbackSessionId: number;
  isPlaying: boolean;
  muted: boolean;
  seekRequest: TvSeekRequest | null;
  query: string;
  filter: KaraokeFilter;
  youtubeResults: Song[];
  youtubeLoading: boolean;
  youtubeLoadingMore: boolean;
  youtubeHasMore: boolean;
  youtubeHasSearched: boolean;
  youtubeError: string | null;
  onNavigateView: (view: ViewKey) => void;
  onSelectTab: (tab: DesktopLibraryTab) => void;
  onToggleTheme: () => void;
  onFullscreen: () => void;
  onOpenHistory: () => void;
  onCloseHistory: () => void;
  onReplayHistory: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
  onQueryChange: (value: string) => void;
  onSearchYouTube: (queryOverride?: string) => void;
  onLoadMoreYouTube: () => void;
  onFilterChange: (filter: KaraokeFilter) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onVolume: (value: number) => void;
  onVolumeStep: (delta: number) => void;
  onToggleMute: () => void;
  onSeek: (value: number) => void;
  onYouTubeTimeUpdate: (
    time: number,
    duration: number,
    playbackSessionId: number
  ) => void;
  onYouTubeEnded: (playbackSessionId: number) => void;
  onYouTubeError: (
    message: string,
    code?: number,
    videoId?: string,
    playbackSessionId?: number,
  ) => void;
  onWelcomeMediaError: (source: string, reason: string) => void;
  onAdd: (song: Song, requestedBy?: string) => void;
  onPlaySongNow: (song: Song, singer?: string) => void;
  onPlayFromQueue: (id: string) => void;
  onReorderQueue: (nextQueue: QueueEntry[]) => void;
  onRemoveQueue: (id: string) => void;
  onClearQueue: (confirmed?: boolean) => void;
  onTvConfigChange: (patch: Partial<TvDisplayConfig>) => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onRefreshDisplays: () => Promise<boolean | null>;
  onExportBackupJson: () => void;
  onImportBackupJson: (file: File) => void;
  notify: (message: string, kind?: ToastKind) => void;
  /** LAN IP detected from the guest server for QR code display */
  qrLanIp?: string;
  /** QR guest server port */
  qrPort?: number;
  /** Called when the operator starts or stops the QR guest server. */
  onQrServerChange?: (lanIp: string, port: number) => void;
}

export function DesktopModeShell({
  view,
  tab,
  darkTheme,
  displayMode,
  displays,
  lastDisplaySyncAt,
  databaseStatus,
  recoveryHasSqliteCopy,
  recoveryActionBusy,
  onKeepBrowserData,
  onUseSqliteData,
  tvConfig,
  settings,
  couple,
  welcomeMedia,
  welcomeMediaAvailable,
  song,
  currentSinger,
  queue,
  history,
  historyOpen,
  toasts,
  time,
  playbackSessionId,
  isPlaying,
  muted,
  seekRequest,
  query,
  filter,
  youtubeResults,
  youtubeLoading,
  youtubeLoadingMore,
  youtubeHasMore,
  youtubeHasSearched,
  youtubeError,
  onNavigateView,
  onSelectTab,
  onToggleTheme,
  onFullscreen,
  onOpenHistory,
  onCloseHistory,
  onReplayHistory,
  onClearHistory,
  onQueryChange,
  onSearchYouTube,
  onLoadMoreYouTube,
  onFilterChange,
  onTogglePlay,
  onNext,
  onVolume,
  onVolumeStep,
  onToggleMute,
  onSeek,
  onYouTubeTimeUpdate,
  onYouTubeEnded,
  onYouTubeError,
  onWelcomeMediaError,
  onAdd,
  onPlaySongNow,
  onPlayFromQueue,
  onReorderQueue,
  onRemoveQueue,
  onClearQueue,
  onTvConfigChange,
  onSettingsChange,
  onRefreshDisplays,
  onExportBackupJson,
  onImportBackupJson,
  notify,
  qrLanIp,
  qrPort,
  onQrServerChange,
}: DesktopModeShellProps) {
  const [theaterMode, setTheaterMode] = useState(false);
  const [settingsSection, setSettingsSection] =
    useState<DesktopSettingsSection>("audio");

  const page: DesktopPageKey = view === "settings" ? "settings" : "stage";

  function handleNavigatePage(nextPage: DesktopPageKey) {
    onNavigateView(nextPage === "settings" ? "settings" : "karaoke");
  }

  function handleOpenDisplayCheck() {
    setSettingsSection("system");
    onNavigateView("settings");
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        if (page !== "stage") onNavigateView("karaoke");
        setTheaterMode((prev) => !prev);
        return;
      }

      if (event.key === "Escape" && page === "settings" && !historyOpen) {
        event.preventDefault();
        onNavigateView("karaoke");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [page, historyOpen, onNavigateView]);

  const rootClassName = `dsk-shell ${
    darkTheme ? "app-shell--ext-dark" : "app-shell--ext-light"
  }`;

  return (
    <div className={rootClassName}>
      <DesktopTopNav
        page={page}
        settingsSection={settingsSection}
        displayMode={displayMode}
        darkTheme={darkTheme}
        theaterMode={theaterMode}
        queueCount={queue.length}
        historyCount={history.length}
        song={song}
        isPlaying={isPlaying}
        onNavigatePage={handleNavigatePage}
        onSelectSettingsSection={setSettingsSection}
        onOpenDisplayCheck={handleOpenDisplayCheck}
        onToggleTheater={() => setTheaterMode((prev) => !prev)}
        onTogglePlay={onTogglePlay}
        onOpenHistory={onOpenHistory}
        onToggleTheme={onToggleTheme}
        onFullscreen={onFullscreen}
      />

      <main className="dsk-shell-main">
        {/* Keep Karaoke Stage mounted so navigating to Desktop Settings never resets or interrupts live playback */}
        <DesktopKaraokePage
          active={page === "stage"}
          theaterMode={theaterMode}
          song={song}
          couple={couple}
          welcomeMedia={welcomeMedia}
          welcomeMediaAvailable={welcomeMediaAvailable}
          currentSinger={currentSinger}
          queue={queue}
          tab={tab}
          time={time}
          playbackSessionId={playbackSessionId}
          isPlaying={isPlaying}
          volume={settings.bgVolume}
          muted={muted}
          seekRequest={seekRequest}
          query={query}
          filter={filter}
          youtubeResults={youtubeResults}
          youtubeLoading={youtubeLoading}
          youtubeLoadingMore={youtubeLoadingMore}
          youtubeHasMore={youtubeHasMore}
          youtubeHasSearched={youtubeHasSearched}
          youtubeError={youtubeError}
          onExitTheater={() => setTheaterMode(false)}
          onSelectTab={onSelectTab}
          onQueryChange={onQueryChange}
          onSearchYouTube={onSearchYouTube}
          onLoadMoreYouTube={onLoadMoreYouTube}
          onFilterChange={onFilterChange}
          onTogglePlay={onTogglePlay}
          onNext={onNext}
          onVolume={onVolume}
          onVolumeStep={onVolumeStep}
          onToggleMute={onToggleMute}
          onSeek={onSeek}
          onYouTubeTimeUpdate={onYouTubeTimeUpdate}
          onYouTubeEnded={onYouTubeEnded}
          onYouTubeError={onYouTubeError}
          onWelcomeMediaError={onWelcomeMediaError}
          onAdd={onAdd}
          onPlaySongNow={onPlaySongNow}
          onPlayFromQueue={onPlayFromQueue}
          onReorderQueue={onReorderQueue}
          onRemoveQueue={onRemoveQueue}
          onClearQueue={onClearQueue}
        />

        {page === "settings" && (
          <div className="dsk-settings-layer">
            <DesktopSettingsPage
              section={settingsSection}
              databaseStatus={databaseStatus}
              recoveryHasSqliteCopy={recoveryHasSqliteCopy}
              recoveryActionBusy={recoveryActionBusy}
              onKeepBrowserData={onKeepBrowserData}
              onUseSqliteData={onUseSqliteData}
              displayMode={displayMode}
              displays={displays}
              lastDisplaySyncAt={lastDisplaySyncAt}
              tvConfig={tvConfig}
              settings={settings}
              queueCount={queue.length}
              historyCount={history.length}
              onTvConfigChange={onTvConfigChange}
              onSettingsChange={onSettingsChange}
              onRefreshDisplays={onRefreshDisplays}
              onClearQueue={onClearQueue}
              onOpenHistory={onOpenHistory}
              onExportBackupJson={onExportBackupJson}
              onImportBackupJson={onImportBackupJson}
              notify={notify}
              onQrServerChange={onQrServerChange}
            />
          </div>
        )}
      </main>

      <HistoryModal
        open={historyOpen}
        history={history}
        onClose={onCloseHistory}
        onReplay={onReplayHistory}
        onClearHistory={onClearHistory}
      />

      {/* QR Guest Song Request code display — visible in Desktop Mode */}
      {qrLanIp && (
        <div className="qr-desktop-display" aria-label="Mã QR yêu cầu bài hát">
          <QrCodeDisplay lanIp={qrLanIp} port={qrPort} size={150} onNotify={notify} />
        </div>
      )}

      <Toasts toasts={toasts} />
    </div>
  );
}
