import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  ArrowUpToLine,
  AudioLines,
  Check,
  ChevronUp,
  GripVertical,
  Heart,
  Leaf,
  ListMusic,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Brand } from "../components/Brand";
import { WelcomeVideoLayer } from "../components/WelcomeVideoLayer";
import { YouTubeStagePlayer } from "../components/YouTubeStagePlayer";
import type { TvSeekRequest } from "../tvDisplay";
import type {
  CoupleInfo,
  KaraokeFilter,
  QueueEntry,
  Song,
  WelcomeMediaConfig,
} from "../types";
import {
  formatTime,
  getCoupleDisplayNames,
  normalize,
} from "../utils";
import {
  EMPTY_KARAOKE_SEARCH_MESSAGE,
  isSongEligibleForKaraoke,
} from "../youtube";

export type DesktopLibraryTab = "catalog" | "queue";

const PRIMARY_FILTERS: Array<{
  key: KaraokeFilter;
  label: string;
  searchQuery: string;
  icon: typeof Music;
}> = [
  { key: "Nhạc cưới", label: "Nhạc cưới", searchQuery: "nhạc đám cưới", icon: Heart },
  { key: "Bolero", label: "Bolero", searchQuery: "bolero trữ tình", icon: Sparkles },
  { key: "Pop", label: "Nhạc Trẻ", searchQuery: "nhạc trẻ hot", icon: Music },
  { key: "Ballad", label: "Ballad", searchQuery: "nhạc ballad", icon: AudioLines },
  { key: "Song ca", label: "Song ca", searchQuery: "song ca nam nữ", icon: Users },
  { key: "Dân ca", label: "Dân ca", searchQuery: "dân ca quê hương", icon: Leaf },
  { key: "Remix", label: "Remix", searchQuery: "nhạc remix sôi động", icon: Shuffle },
];

type VoiceFilter = "all" | "Nam" | "Nữ" | "Song ca";
type DesktopPlayerState =
  | "loading"
  | "transitioning"
  | "playing"
  | "paused"
  | "ended"
  | "error";

interface DesktopKaraokePageProps {
  active: boolean;
  theaterMode: boolean;
  song: Song | null;
  couple: CoupleInfo;
  welcomeMedia: WelcomeMediaConfig | null;
  welcomeMediaAvailable: boolean;
  currentSinger: string;
  queue: QueueEntry[];
  tab: DesktopLibraryTab;
  time: number;
  playbackSessionId: number;
  isPlaying: boolean;
  volume: number;
  muted: boolean;
  seekRequest: TvSeekRequest | null;
  query: string;
  filter: KaraokeFilter;
  youtubeResults: Song[];
  youtubeLoading: boolean;
  youtubeLoadingMore: boolean;
  youtubeHasMore: boolean;
  youtubeHasSearched?: boolean;
  youtubeError: string | null;
  onExitTheater: () => void;
  onSelectTab: (tab: DesktopLibraryTab) => void;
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
  onYouTubeTimeUpdate: (time: number, duration: number, playbackSessionId: number) => void;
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
}

export function DesktopKaraokePage({
  active,
  theaterMode,
  song,
  couple,
  welcomeMedia,
  welcomeMediaAvailable,
  currentSinger,
  queue,
  tab,
  time,
  playbackSessionId,
  isPlaying,
  volume,
  muted,
  seekRequest,
  query,
  filter,
  youtubeResults,
  youtubeLoading,
  youtubeLoadingMore,
  youtubeHasMore,
  youtubeHasSearched = false,
  youtubeError,
  onExitTheater,
  onSelectTab,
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
}: DesktopKaraokePageProps) {
  const [voiceFilter, setVoiceFilter] = useState<VoiceFilter>("all");
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [quickSingerName, setQuickSingerName] = useState("");
  const [quickSingerTable, setQuickSingerTable] = useState("");
  const [singerDrawerOpen, setSingerDrawerOpen] = useState(false);
  const [dragQueueId, setDragQueueId] = useState<string | null>(null);
  const [dragOverQueueId, setDragOverQueueId] = useState<string | null>(null);
  const [stageFullscreen, setStageFullscreen] = useState(false);
  const [playerState, setPlayerState] = useState<DesktopPlayerState>(
    song ? "loading" : "paused",
  );
  const playerStateRef = useRef(playerState);
  const previousSongIdRef = useRef<string | null>(song?.id ?? null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const singerInputRef = useRef<HTMLInputElement>(null);
  const stageViewportRef = useRef<HTMLElement>(null);

  const progress =
    song && song.duration > 0 ? Math.min(100, (time / song.duration) * 100) : 0;

  const queuedIds = useMemo(
    () => new Set(queue.map((entry) => entry.song.id)),
    [queue]
  );

  const eligibleResults = useMemo(
    () => youtubeResults.filter((item) => isSongEligibleForKaraoke(item)),
    [youtubeResults]
  );

  const q = normalize(query);

  const results = useMemo(() => {
    const byVoice =
      voiceFilter === "all"
        ? eligibleResults
        : eligibleResults.filter((item) => item.voice === voiceFilter);

    if (!q) return byVoice;
    return byVoice.filter((item) =>
      normalize(`${item.title} ${item.artist} ${item.code}`).includes(q)
    );
  }, [eligibleResults, voiceFilter, q]);

  useEffect(() => {
    setVoiceFilter("all");
  }, [youtubeResults]);

  useEffect(() => {
    if (!song) {
      if (playerStateRef.current !== "ended") {
        playerStateRef.current = "paused";
        setPlayerState("paused");
      }
      previousSongIdRef.current = null;
      return;
    }

    const songChanged =
      previousSongIdRef.current !== null &&
      previousSongIdRef.current !== song.id;
    const nextState: DesktopPlayerState = !isSongEligibleForKaraoke(song)
      ? "error"
      : songChanged
        ? "transitioning"
        : "loading";
    playerStateRef.current = nextState;
    setPlayerState(nextState);
    previousSongIdRef.current = song.id;
  }, [playbackSessionId, song?.id, song?.youtubeValidationStatus]);

  function handlePlayerStateChange(
    nextState: DesktopPlayerState,
    eventSessionId: number,
  ) {
    if (eventSessionId !== playbackSessionId) return;
    playerStateRef.current = nextState;
    setPlayerState(nextState);
  }

  useEffect(() => {
    const onFullscreenChange = () => {
      setStageFullscreen(
        Boolean(
          stageViewportRef.current &&
            document.fullscreenElement === stageViewportRef.current
        )
      );
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onExitTheater();
        if (tab !== "catalog") onSelectTab("catalog");
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, tab, onSelectTab, onExitTheater]);

  const volumeLevel = muted ? 0 : volume;
  const VolumeIcon =
    volumeLevel === 0 ? VolumeX : volumeLevel < 45 ? Volume1 : Volume2;
  const stageStatusLabel = (() => {
    switch (playerState) {
      case "loading":
        return "Đang tải bài hát";
      case "transitioning":
        return "Đang chuyển bài";
      case "playing":
        return "Đang phát Karaoke";
      case "paused":
        return song ? "Đang tạm dừng" : "Sân khấu sẵn sàng";
      case "ended":
        return "Bài hát đã kết thúc";
      case "error":
        return "Không thể phát bài hát này";
    }
  })();

  const nextQueued = queue[0] ?? null;

  function resolveQuickSingerLabel(): string | undefined {
    const name = quickSingerName.trim();
    const table = quickSingerTable.trim();
    if (!name && !table) return undefined;
    if (name && table) return `${name} · ${table}`;
    return name || table;
  }

  const activeQuickSingerLabel = resolveQuickSingerLabel();

  function openTabAndFocusSearch(targetTab: DesktopLibraryTab) {
    onExitTheater();
    onSelectTab(targetTab);
    if (targetTab === "catalog") {
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  }

  function handleToggleSingerDrawer() {
    setSingerDrawerOpen((open) => {
      const next = !open;
      if (next) {
        window.setTimeout(() => singerInputRef.current?.focus(), 0);
      }
      return next;
    });
  }

  function handleAddWithQuickSinger(targetSong: Song) {
    const label = resolveQuickSingerLabel();
    onAdd(targetSong, label);
    if (label) {
      setQuickSingerName("");
      setQuickSingerTable("");
      setSingerDrawerOpen(false);
    }
  }

  function handlePlayWithQuickSinger(targetSong: Song) {
    if (song?.id === targetSong.id) {
      onTogglePlay();
      return;
    }
    const label = resolveQuickSingerLabel();
    onPlaySongNow(targetSong, label);
    if (label) {
      setQuickSingerName("");
      setQuickSingerTable("");
      setSingerDrawerOpen(false);
    }
  }

  function handleSongMainClick(targetSong: Song) {
    setSelectedSongId(targetSong.id);
    if (!song) {
      handlePlayWithQuickSinger(targetSong);
    }
  }

  function handlePrimaryPlay() {
    if (song) {
      if (!isSongEligibleForKaraoke(song)) return;
      onTogglePlay();
      return;
    }
    if (queue.length > 0) {
      onNext();
      return;
    }
    const candidate = results[0];
    if (candidate) onPlaySongNow(candidate);
  }

  function handleShuffle() {
    if (queue.length > 1) {
      const copy = [...queue];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      onReorderQueue(copy);
      return;
    }

    const pool = results.filter((item) => item.id !== song?.id);
    if (pool.length > 0) {
      const pick = pool[Math.floor(Math.random() * pool.length)];
      onPlaySongNow(pick);
    }
  }

  function handleMoveQueueToTop(index: number) {
    if (index <= 0 || queue.length < 2) return;
    const copy = [...queue];
    const [picked] = copy.splice(index, 1);
    copy.unshift(picked);
    onReorderQueue(copy);
  }

  function handleDropQueueEntry(targetId: string) {
    if (!dragQueueId || dragQueueId === targetId) {
      setDragQueueId(null);
      setDragOverQueueId(null);
      return;
    }
    const fromIdx = queue.findIndex((e) => e.id === dragQueueId);
    const toIdx = queue.findIndex((e) => e.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDragQueueId(null);
      setDragOverQueueId(null);
      return;
    }
    const next = [...queue];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onReorderQueue(next);
    setDragQueueId(null);
    setDragOverQueueId(null);
  }

  async function handleToggleStageFullscreen() {
    try {
      if (
        stageViewportRef.current &&
        document.fullscreenElement === stageViewportRef.current
      ) {
        await document.exitFullscreen();
      } else if (stageViewportRef.current) {
        await stageViewportRef.current.requestFullscreen();
      }
    } catch {
      setStageFullscreen(false);
    }
  }

  function handleTryPopularSearch() {
    const popularQuery = "nhạc đám cưới";
    onQueryChange(popularQuery);
    onSearchYouTube(popularQuery);
  }

  const featuredRowId = song?.id ?? selectedSongId ?? null;

  return (
    <div
      className={`dsk-body-grid${theaterMode ? " is-theater" : ""}${
        !active ? " is-backgrounded" : ""
      }`}
      aria-hidden={!active}
    >
      {/* Left Primary Column: Karaoke Stage + Transport + Up Next */}
      <section
        ref={stageViewportRef}
        className="dsk-stage-column"
        aria-label="Sân khấu Karaoke trên máy tính"
      >
        <div className="dsk-stage-card">
          <div className="dsk-stage-card-head">
            <div className="dsk-stage-status-group">
              <span
                className={`dsk-live-pill is-${playerState}`}
                role="status"
                aria-live="polite"
              >
                <span className="dsk-live-dot" aria-hidden="true" />
                <span>{stageStatusLabel}</span>
              </span>

              {song && currentSinger && currentSinger !== "Sân khấu chính" && (
                <span className="dsk-singer-chip">
                  <Mic size={12} strokeWidth={2} />
                  <span>{currentSinger}</span>
                </span>
              )}
            </div>

            <div className="dsk-stage-head-actions">
              <button
                type="button"
                className="dsk-stage-fs-btn is-accent"
                aria-pressed={stageFullscreen}
                onClick={() => void handleToggleStageFullscreen()}
                title={
                  stageFullscreen
                    ? "Thu nhỏ sân khấu"
                    : "Phóng to video Karaoke toàn màn hình"
                }
              >
                {stageFullscreen ? (
                  <Minimize2 size={14} strokeWidth={2} />
                ) : (
                  <Maximize2 size={14} strokeWidth={2} />
                )}
                <span>{stageFullscreen ? "Thu nhỏ" : "Phóng to sân khấu"}</span>
              </button>
            </div>
          </div>

          {/* 16:9 Karaoke Stage Frame */}
          <div className="dsk-stage-viewport">
            {song?.youtubeVideoId && isSongEligibleForKaraoke(song) ? (
              <YouTubeStagePlayer
                key={`${song.youtubeVideoId}:${playbackSessionId}`}
                videoId={song.youtubeVideoId}
                playbackSessionId={playbackSessionId}
                isPlaying={isPlaying}
                volume={volume}
                muted={muted}
                isMaster
                initialTime={time}
                seekRequest={seekRequest}
                onTimeUpdate={onYouTubeTimeUpdate}
                onEnded={onYouTubeEnded}
                onError={onYouTubeError}
                onStateChange={handlePlayerStateChange}
              />
            ) : welcomeMedia && welcomeMediaAvailable ? (
              <WelcomeVideoLayer
                config={welcomeMedia}
                volume={volume}
                muted={muted}
                onPlaybackError={onWelcomeMediaError}
              />
            ) : (
              <div className="dsk-welcome-stage">
                <div className="dsk-welcome-glow" aria-hidden="true" />
                <div className="dsk-welcome-inner">
                  <Brand logoUrl={couple.logoUrl?.trim() || undefined} />
                  <span className="dsk-welcome-kicker">
                    CHÀO MỪNG QUÝ KHÁCH · SÂN KHẤU KARAOKE
                  </span>
                  <h1 className="dsk-welcome-title">
                    {getCoupleDisplayNames(couple).bride} &amp; {getCoupleDisplayNames(couple).groom}
                  </h1>
                  <p className="dsk-welcome-hint">
                    {theaterMode
                      ? "Tìm và chọn một bài hát Karaoke để bắt đầu."
                      : "Sân khấu đã sẵn sàng — chọn bài hát để bắt đầu."}
                  </p>
                  {theaterMode && (
                    <button
                      type="button"
                      className="dsk-welcome-cta"
                      onClick={() => openTabAndFocusSearch("catalog")}
                    >
                      <Search size={14} strokeWidth={2.1} />
                      <span>Tìm & chọn bài hát</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Integrated Transport & Now Playing Bar */}
          <div className="dsk-transport-bar">
            <div className="dsk-now-info-row">
              <div className="dsk-now-titles">
                <strong title={song?.title}>
                  {song ? song.title : "Chưa có bài hát đang phát"}
                </strong>
                <span>
                  {song
                    ? currentSinger && currentSinger !== "Sân khấu chính"
                      ? `${song.artist} · 🎤 ${currentSinger}`
                      : `${song.artist} · ${
                          song.voice === "Song ca"
                            ? "Song ca"
                            : `Tone ${song.voice}`
                        }`
                    : "Bấm “Hát ngay” hoặc “+ Xếp bài” ở danh sách bài hát để bắt đầu"}
                </span>
              </div>

              <span className="dsk-time-readout">
                {song
                  ? `${formatTime(time)} / ${formatTime(song.duration)}`
                  : "00:00 / 00:00"}
              </span>
            </div>

            <div className="dsk-seek-row">
              <input
                type="range"
                className="ext-seek-slider"
                min={0}
                max={song?.duration ?? 100}
                step={1}
                disabled={!song}
                value={song ? Math.min(time, song.duration) : 0}
                onChange={(event) => onSeek(Number(event.target.value))}
                style={{ "--p": `${progress}%` } as CSSProperties}
                aria-label="Tiến trình bài hát"
              />
            </div>

            <div className="dsk-controls-row">
              <div className="dsk-controls-left">
                <button
                  type="button"
                  className="ext-ctrl-btn is-aux"
                  onClick={handleShuffle}
                  title={
                    queue.length > 1
                      ? "Xáo trộn hàng chờ"
                      : "Phát ngẫu nhiên một bài"
                  }
                  aria-label="Xáo trộn"
                >
                  <Shuffle size={15} strokeWidth={1.9} />
                </button>

                <button
                  type="button"
                  className="ext-ctrl-btn"
                  onClick={() => onSeek(0)}
                  disabled={!song}
                  title="Phát lại từ đầu"
                  aria-label="Phát lại từ đầu"
                >
                  <SkipBack size={16} fill="currentColor" strokeWidth={0} />
                </button>

                <button
                  type="button"
                  className="ext-ctrl-play"
                  onClick={handlePrimaryPlay}
                  aria-label={isPlaying && song ? "Tạm dừng" : "Phát nhạc"}
                >
                  {isPlaying && song ? (
                    <Pause size={20} fill="currentColor" strokeWidth={0} />
                  ) : (
                    <Play
                      size={20}
                      fill="currentColor"
                      strokeWidth={0}
                      style={{ marginLeft: 2 }}
                    />
                  )}
                </button>

                <button
                  type="button"
                  className="ext-ctrl-btn"
                  onClick={onNext}
                  disabled={queue.length === 0}
                  title={
                    queue.length > 0
                      ? "Chuyển sang bài tiếp theo"
                      : "Hàng chờ đang trống"
                  }
                  aria-label="Qua bài"
                >
                  <SkipForward size={16} fill="currentColor" strokeWidth={0} />
                </button>
              </div>

              <div className="dsk-volume-inline" aria-label="Điều chỉnh âm lượng Karaoke">
                <button
                  type="button"
                  className="dsk-vol-step-btn"
                  onClick={() => onVolumeStep(-5)}
                  disabled={volume <= 0}
                  title={volume <= 0 ? "Âm lượng đang ở mức 0%" : "Giảm âm lượng 5%"}
                  aria-label="Giảm âm lượng 5 phần trăm"
                >
                  <Volume1 size={15} strokeWidth={1.9} />
                  <span>−</span>
                </button>
                <button
                  type="button"
                  className="dsk-vol-mute-btn"
                  onClick={onToggleMute}
                  title={muted ? "Bật tiếng" : "Tắt tiếng"}
                  aria-label={muted ? "Bật tiếng" : "Tắt tiếng"}
                >
                  <VolumeIcon size={16} strokeWidth={1.9} />
                </button>
                <input
                  type="range"
                  className="ext-seek-slider dsk-vol-slider"
                  min={0}
                  max={100}
                  value={volumeLevel}
                  onChange={(event) => onVolume(Number(event.target.value))}
                  style={{ "--p": `${volumeLevel}%` } as CSSProperties}
                  aria-label="Thanh âm lượng"
                />
                <span className="dsk-vol-pct">{volumeLevel}%</span>
                <button
                  type="button"
                  className="dsk-vol-step-btn"
                  onClick={() => onVolumeStep(5)}
                  disabled={volume >= 100}
                  title={volume >= 100 ? "Âm lượng đang ở mức 100%" : "Tăng âm lượng 5%"}
                  aria-label="Tăng âm lượng 5 phần trăm"
                >
                  <Volume2 size={15} strokeWidth={1.9} />
                  <span>+</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Compact Up-Next Strip beneath the Stage */}
        <div className="dsk-upnext-strip">
          {nextQueued ? (
            <>
              <div className="dsk-upnext-meta">
                <span className="dsk-upnext-label">Tiếp theo</span>
                <strong title={nextQueued.song.title}>
                  {nextQueued.song.title}
                </strong>
                <span>
                  {nextQueued.requestedBy &&
                  nextQueued.requestedBy !== "Sân khấu chính"
                    ? `🎤 ${nextQueued.requestedBy} · ${nextQueued.song.artist}`
                    : nextQueued.song.artist}
                </span>
              </div>
              <div className="dsk-upnext-actions">
                <button
                  type="button"
                  className="dsk-upnext-play-btn"
                  onClick={() => onPlayFromQueue(nextQueued.id)}
                >
                  <Play size={11} fill="currentColor" strokeWidth={0} />
                  <span>Phát ngay</span>
                </button>
                <button
                  type="button"
                  className="ext-side-link"
                  onClick={() => openTabAndFocusSearch("queue")}
                >
                  Hàng chờ ({queue.length}) →
                </button>
              </div>
            </>
          ) : (
            <div className="dsk-upnext-empty-row">
              <div className="dsk-upnext-empty">
                <ListMusic size={15} strokeWidth={1.9} />
                <span>
                  Hàng chờ đang trống · Chọn bài để xếp lượt biểu diễn tiếp theo.
                </span>
              </div>
              {theaterMode && (
                <button
                  type="button"
                  className="ext-side-link"
                  onClick={() => openTabAndFocusSearch("catalog")}
                >
                  + Chọn bài hát →
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Right Integrated Library & Queue Panel */}
      {!theaterMode && (
        <aside className="dsk-library-column" aria-label="Kho bài hát và Hàng chờ">
          <div className="dsk-panel-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "catalog"}
              className={`dsk-panel-tab${tab === "catalog" ? " active" : ""}`}
              onClick={() => onSelectTab("catalog")}
            >
              <Music size={15} strokeWidth={2} />
              <span>Kho bài hát</span>
              {eligibleResults.length > 0 && (
                <span className="dsk-tab-subcount">{results.length}</span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === "queue"}
              className={`dsk-panel-tab${tab === "queue" ? " active" : ""}`}
              onClick={() => onSelectTab("queue")}
            >
              <ListMusic size={15} strokeWidth={2} />
              <span>Hàng chờ</span>
              {queue.length > 0 && (
                <span className="dsk-tab-badge">{queue.length}</span>
              )}
            </button>
          </div>

          {tab === "catalog" ? (
            <div className="dsk-panel-body">
              <form
                className="ext-search-bar dsk-search-bar"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSearchYouTube();
                }}
              >
                {youtubeLoading ? (
                  <Loader2 size={16} strokeWidth={1.9} className="yt-spin" />
                ) : (
                  <Search size={16} strokeWidth={1.9} />
                )}
                <input
                  ref={searchInputRef}
                  value={query}
                  onChange={(event) => onQueryChange(event.target.value)}
                  placeholder="Tìm bài hát, ca sĩ... (Ctrl+K)"
                  aria-label="Tìm kiếm bài hát"
                />
                {query && (
                  <button
                    type="button"
                    className="ext-search-clear"
                    onClick={() => {
                      onQueryChange("");
                      const activeGenre =
                        PRIMARY_FILTERS.find((item) => item.key === filter) ??
                        PRIMARY_FILTERS[0];
                      if (activeGenre) {
                        onSearchYouTube(activeGenre.searchQuery);
                      }
                    }}
                    aria-label="Xoá từ khoá"
                  >
                    <X size={13} />
                  </button>
                )}
                <button
                  type="submit"
                  className="ext-yt-submit-btn"
                  disabled={youtubeLoading}
                >
                  <Search size={13} strokeWidth={2} />
                  <span>Tìm</span>
                </button>
              </form>

              {youtubeError && (
                <div className="yt-error-banner" role="alert">
                  <AlertCircle size={15} strokeWidth={2} />
                  <span>{youtubeError}</span>
                </div>
              )}

              <div
                className="dsk-genre-strip"
                role="group"
                aria-label="Thể loại gợi ý Karaoke"
              >
                {PRIMARY_FILTERS.map((item) => {
                  const Icon = item.icon;
                  const isActiveGenre = !query.trim() && filter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={`ext-pill dsk-compact-pill${
                        isActiveGenre ? " active" : ""
                      }`}
                      onClick={() => {
                        onFilterChange(item.key);
                        onQueryChange("");
                        onSearchYouTube(item.searchQuery);
                      }}
                    >
                      <Icon size={12} strokeWidth={1.95} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {eligibleResults.length > 0 && (
                <div className="dsk-filter-toolbar">
                  <div
                    className="dsk-voice-segmented"
                    role="group"
                    aria-label="Lọc theo tông giọng"
                  >
                    {(
                      [
                        { key: "all", label: `Tất cả (${eligibleResults.length})` },
                        { key: "Nam", label: "Nam" },
                        { key: "Nữ", label: "Nữ" },
                        { key: "Song ca", label: "Song ca" },
                      ] as Array<{ key: VoiceFilter; label: string }>
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        className={`dsk-voice-seg-btn${
                          voiceFilter === item.key ? " active" : ""
                        }`}
                        onClick={() => setVoiceFilter(item.key)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="dsk-singer-toggle-wrap">
                    <button
                      type="button"
                      className={`dsk-singer-toggle-btn${
                        singerDrawerOpen || activeQuickSingerLabel
                          ? " is-active"
                          : ""
                      }`}
                      onClick={handleToggleSingerDrawer}
                      title="Gán tên người hát hoặc số bàn cho bài sắp chọn"
                    >
                      {activeQuickSingerLabel ? (
                        <Mic size={12} strokeWidth={2.1} />
                      ) : (
                        <UserPlus size={12} strokeWidth={2} />
                      )}
                      <span className="dsk-singer-toggle-text">
                        {activeQuickSingerLabel ?? "Gán người hát"}
                      </span>
                      {singerDrawerOpen && !activeQuickSingerLabel && (
                        <ChevronUp size={12} strokeWidth={2} />
                      )}
                    </button>

                    {activeQuickSingerLabel && (
                      <button
                        type="button"
                        className="dsk-singer-quick-clear"
                        onClick={() => {
                          setQuickSingerName("");
                          setQuickSingerTable("");
                          setSingerDrawerOpen(false);
                        }}
                        title="Xoá thông tin người hát"
                        aria-label="Xoá thông tin người hát"
                      >
                        <X size={12} strokeWidth={2.2} />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {eligibleResults.length > 0 && singerDrawerOpen && (
                <div
                  className="ext-singer-assign-bar dsk-singer-drawer"
                  aria-label="Gán tên người hát khi thêm bài"
                >
                  <Mic
                    size={13}
                    strokeWidth={1.9}
                    className="ext-singer-assign-icon"
                  />
                  <input
                    ref={singerInputRef}
                    type="text"
                    className="ext-singer-input"
                    value={quickSingerName}
                    onChange={(e) => setQuickSingerName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setSingerDrawerOpen(false);
                      }
                    }}
                    placeholder="Tên người hát (VD: Anh Tuấn)"
                    maxLength={50}
                    aria-label="Tên người hát khi thêm bài"
                  />
                  <input
                    type="text"
                    className="ext-singer-input ext-singer-input--table dsk-singer-table"
                    value={quickSingerTable}
                    onChange={(e) => setQuickSingerTable(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setSingerDrawerOpen(false);
                      }
                    }}
                    placeholder="Số bàn (VD: Bàn 5)"
                    maxLength={24}
                    aria-label="Số bàn khi thêm bài"
                  />
                  <button
                    type="button"
                    className="dsk-singer-done-btn"
                    onClick={() => setSingerDrawerOpen(false)}
                  >
                    Xong
                  </button>
                </div>
              )}

              {youtubeLoading ? (
                <div className="ext-empty-state dsk-empty-state">
                  <Loader2 size={26} strokeWidth={1.7} className="yt-spin" />
                  <strong>Đang tìm kiếm bài hát...</strong>
                  <p>Đang tải danh sách bài hát karaoke phù hợp.</p>
                </div>
              ) : results.length === 0 ? (
                <div className="ext-empty-state dsk-empty-state">
                  <Music size={28} strokeWidth={1.6} />
                  <strong>
                    {eligibleResults.length > 0
                      ? "Không có bản thu đúng bộ lọc này"
                      : youtubeHasSearched
                        ? EMPTY_KARAOKE_SEARCH_MESSAGE
                        : "Bắt đầu tìm kiếm bài hát"}
                  </strong>
                  <p>
                    {eligibleResults.length > 0
                      ? "Chọn “Tất cả” để xem toàn bộ kết quả Karaoke vừa tìm."
                      : youtubeHasSearched
                        ? "Thử nhập tên bài hát kèm ca sĩ hoặc chọn một thể loại phía trên."
                        : "Nhập tên bài hát hoặc ca sĩ để hát trực tiếp trên máy tính."}
                  </p>
                  {eligibleResults.length > 0 ? (
                    <button
                      type="button"
                      className="ext-popular-cta"
                      onClick={() => setVoiceFilter("all")}
                    >
                      <span>Xem tất cả ({eligibleResults.length})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ext-popular-cta"
                      onClick={handleTryPopularSearch}
                    >
                      <Search size={14} strokeWidth={2} />
                      <span>Thử với từ khoá phổ biến</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="dsk-song-list">
                  {results.map((item) => {
                    const isPlayingThis = song?.id === item.id;
                    const isFeatured = featuredRowId === item.id;
                    const isQueued = queuedIds.has(item.id);
                    const toneModifier =
                      item.voice === "Nam"
                        ? "is-male"
                        : item.voice === "Nữ"
                          ? "is-female"
                          : "is-duet";

                    return (
                      <div
                        key={item.id}
                        className={`dsk-song-row${
                          isFeatured ? " is-featured" : ""
                        }${isPlayingThis ? " is-playing" : ""}`}
                        onClick={() => setSelectedSongId(item.id)}
                      >
                        <button
                          type="button"
                          className="dsk-song-main"
                          onClick={() => handleSongMainClick(item)}
                          title={
                            song
                              ? `${item.title} — Bấm “Hát ngay” để phát hoặc “+ Xếp bài” để thêm vào hàng chờ`
                              : `Phát ngay: ${item.title}`
                          }
                        >
                          <span className="dsk-song-thumb" aria-hidden="true">
                            {item.thumbnailUrl ? (
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                loading="lazy"
                              />
                            ) : (
                              <AudioLines size={16} strokeWidth={1.8} />
                            )}
                          </span>
                          <span className="dsk-song-titles">
                            <strong className="dsk-song-title-text">
                              {item.title}
                            </strong>
                            <span className="dsk-song-subline">
                              <span
                                className={`ext-voice-tag dsk-tone-tag ${toneModifier}`}
                              >
                                {item.voice === "Song ca"
                                  ? "Song ca"
                                  : `Tone ${item.voice}`}
                              </span>
                              <span className="dsk-song-artist">
                                {item.artist}
                              </span>
                              <span className="dsk-song-dur">
                                {formatTime(item.duration)}
                              </span>
                            </span>
                          </span>
                        </button>

                        <div className="dsk-row-actions">
                          <button
                            type="button"
                            className={`dsk-play-btn${
                              isPlayingThis ? " is-active" : ""
                            }`}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (isPlayingThis) onTogglePlay();
                              else handlePlayWithQuickSinger(item);
                            }}
                            title={
                              isPlayingThis
                                ? isPlaying
                                  ? "Tạm dừng bài đang hát"
                                  : "Tiếp tục phát"
                                : `Hát ngay: ${item.title}`
                            }
                          >
                            {isPlayingThis && isPlaying ? (
                              <Pause
                                size={12}
                                fill="currentColor"
                                strokeWidth={0}
                              />
                            ) : (
                              <Play
                                size={12}
                                fill="currentColor"
                                strokeWidth={0}
                              />
                            )}
                            <span>
                              {isPlayingThis
                                ? isPlaying
                                  ? "Tạm dừng"
                                  : "Tiếp tục"
                                : "Hát ngay"}
                            </span>
                          </button>

                          {!isPlayingThis && (
                            <button
                              type="button"
                              className={`dsk-queue-btn${
                                isQueued ? " is-queued" : ""
                              }`}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (!isQueued) {
                                  handleAddWithQuickSinger(item);
                                }
                              }}
                              disabled={isQueued}
                              title={
                                isQueued
                                  ? "Đã có trong hàng chờ"
                                  : "Thêm vào hàng chờ"
                              }
                            >
                              {isQueued ? (
                                <Check size={12} strokeWidth={2.5} />
                              ) : (
                                <Plus size={12} strokeWidth={2.5} />
                              )}
                              <span>{isQueued ? "Đã xếp" : "Xếp bài"}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {youtubeHasMore && (
                    <div className="ext-load-more-wrap">
                      <button
                        type="button"
                        className="ext-popular-cta"
                        disabled={youtubeLoadingMore}
                        onClick={onLoadMoreYouTube}
                      >
                        {youtubeLoadingMore ? (
                          <Loader2 size={14} className="yt-spin" />
                        ) : (
                          <Plus size={14} />
                        )}
                        <span>
                          {youtubeLoadingMore
                            ? "Đang tải thêm bài hát..."
                            : "Tải thêm kết quả"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="dsk-panel-body">
              <div className="dsk-queue-head">
                <div>
                  <h3>Hàng chờ biểu diễn ({queue.length})</h3>
                  {queue.length > 1 && (
                    <p className="dsk-queue-hint">
                      Kéo thả hoặc bấm ↑ để ưu tiên bài hát lên đầu
                    </p>
                  )}
                </div>
                <div className="dsk-queue-head-actions">
                  <button
                    type="button"
                    className="dsk-queue-add-more-btn"
                    onClick={() => openTabAndFocusSearch("catalog")}
                  >
                    <Plus size={13} strokeWidth={2.2} />
                    <span>Thêm bài</span>
                  </button>
                  {queue.length > 0 && (
                    <button
                      type="button"
                      className="ext-clear-queue-btn"
                      onClick={() => onClearQueue()}
                    >
                      <Trash2 size={13} />
                      <span>Xoá hết</span>
                    </button>
                  )}
                </div>
              </div>

              {queue.length === 0 ? (
                <div className="ext-empty-state dsk-empty-state">
                  <ListMusic size={26} strokeWidth={1.5} />
                  <strong>Hàng chờ hiện đang trống</strong>
                  <p>Chọn bài từ Kho bài hát để xếp lượt biểu diễn.</p>
                  <button
                    type="button"
                    className="ext-pill active"
                    onClick={() => openTabAndFocusSearch("catalog")}
                  >
                    <Plus size={14} />
                    <span>Chọn bài hát ngay</span>
                  </button>
                </div>
              ) : (
                <div className="dsk-song-list">
                  {queue.map((entry, index) => (
                    <div
                      key={entry.id}
                      className={`dsk-song-row ext-queue-draggable${
                        index === 0 ? " is-up-next" : ""
                      }${dragQueueId === entry.id ? " is-dragging" : ""}${
                        dragOverQueueId === entry.id ? " is-drag-over" : ""
                      }`}
                      draggable={queue.length > 1}
                      onDragStart={(e) => {
                        setDragQueueId(entry.id);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", entry.id);
                      }}
                      onDragOver={(e) => {
                        if (!dragQueueId || dragQueueId === entry.id) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dragOverQueueId !== entry.id) {
                          setDragOverQueueId(entry.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverQueueId === entry.id) {
                          setDragOverQueueId(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropQueueEntry(entry.id);
                      }}
                      onDragEnd={() => {
                        setDragQueueId(null);
                        setDragOverQueueId(null);
                      }}
                    >
                      {queue.length > 1 && (
                        <span
                          className="ext-drag-handle"
                          title="Kéo thả để đổi thứ tự"
                          aria-hidden="true"
                        >
                          <GripVertical size={14} />
                        </span>
                      )}
                      <span
                        className={`ext-mini-q-num${
                          index === 0 ? " is-first" : ""
                        }`}
                      >
                        {index + 1}
                      </span>

                      <button
                        type="button"
                        className="dsk-song-main"
                        onClick={() => onPlayFromQueue(entry.id)}
                        title={`Phát ngay: ${entry.song.title}`}
                      >
                        <span className="dsk-song-titles">
                          <strong className="dsk-song-title-text">
                            {entry.song.title}
                          </strong>
                          <span className="dsk-song-subline">
                            {entry.requestedBy &&
                              entry.requestedBy !== "Sân khấu chính" && (
                                <span className="dsk-queue-singer-pill">
                                  🎤 {entry.requestedBy}
                                </span>
                              )}
                            <span className="dsk-song-artist">
                              {entry.song.artist}
                            </span>
                            <span className="dsk-song-dur">
                              {formatTime(entry.song.duration)}
                            </span>
                          </span>
                        </span>
                      </button>

                      <div className="dsk-row-actions">
                        {index > 0 && (
                          <button
                            type="button"
                            className="ext-q-icon-btn"
                            onClick={() => handleMoveQueueToTop(index)}
                            title="Ưu tiên đưa lên đầu hàng chờ"
                            aria-label="Ưu tiên đưa lên đầu hàng chờ"
                          >
                            <ArrowUpToLine size={14} />
                          </button>
                        )}

                        <button
                          type="button"
                          className="ext-q-icon-btn is-remove"
                          onClick={() => onRemoveQueue(entry.id)}
                          title="Xoá khỏi hàng chờ"
                          aria-label="Xoá khỏi hàng chờ"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
