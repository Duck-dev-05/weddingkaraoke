import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsUpDown,
  GripVertical,
  Heart,
  History,
  Leaf,
  ListMusic,
  Loader2,
  Maximize,
  Mic,
  Monitor,
  Moon,
  Music,
  Pause,
  Play,
  Plus,
  Search,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { ExternalPanelKey } from "./Sidebar";
import { YouTubeStagePlayer } from "./YouTubeStagePlayer";
import type { TvSeekRequest } from "../tvDisplay";
import type {
  KaraokeFilter,
  QueueEntry,
  Song,
} from "../types";
import {
  formatTime,
  normalize,
} from "../utils";
import {
  EMPTY_KARAOKE_SEARCH_MESSAGE,
  isSongEligibleForKaraoke,
} from "../youtube";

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

interface ArtworkPalette {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  sun: string;
  hillBack: string;
  hillFront: string;
  variant:
    | "sunset-couple"
    | "blossom"
    | "meadow"
    | "twilight"
    | "daisies"
    | "violet-dusk"
    | "forest";
}

const ARTWORK_PALETTES: ArtworkPalette[] = [
  {
    skyTop: "#5f6e96",
    skyMid: "#d98d67",
    skyBottom: "#f4c47c",
    sun: "#ffeec2",
    hillBack: "#53383a",
    hillFront: "#201519",
    variant: "sunset-couple",
  },
  {
    skyTop: "#eab4c5",
    skyMid: "#f6d4dc",
    skyBottom: "#fff0e8",
    sun: "#ffffff",
    hillBack: "#d97a98",
    hillFront: "#9f4664",
    variant: "blossom",
  },
  {
    skyTop: "#4993dc",
    skyMid: "#8ec7f2",
    skyBottom: "#e3f3ff",
    sun: "#ffffff",
    hillBack: "#78b35e",
    hillFront: "#3f7434",
    variant: "meadow",
  },
  {
    skyTop: "#1f3562",
    skyMid: "#5376b4",
    skyBottom: "#bed4f0",
    sun: "#edf4ff",
    hillBack: "#21314b",
    hillFront: "#0f1726",
    variant: "twilight",
  },
  {
    skyTop: "#6f8f52",
    skyMid: "#8fb06c",
    skyBottom: "#b8cf93",
    sun: "#fffbe6",
    hillBack: "#4d6b38",
    hillFront: "#2e4620",
    variant: "daisies",
  },
  {
    skyTop: "#6e4e9e",
    skyMid: "#c774a3",
    skyBottom: "#f3b391",
    sun: "#ffe5c4",
    hillBack: "#473052",
    hillFront: "#1f1426",
    variant: "violet-dusk",
  },
  {
    skyTop: "#7f9d6f",
    skyMid: "#b8cca0",
    skyBottom: "#ebf1dc",
    sun: "#fffce8",
    hillBack: "#546e44",
    hillFront: "#2b3d22",
    variant: "forest",
  },
];

function hashSongId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function SongArtwork({ songId }: { songId: string }) {
  const palette = ARTWORK_PALETTES[hashSongId(songId) % ARTWORK_PALETTES.length];
  const gradId = `ext-art-${songId}`;

  return (
    <span className="ext-song-thumb" aria-hidden="true">
      <svg viewBox="0 0 112 76" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.skyTop} />
            <stop offset="56%" stopColor={palette.skyMid} />
            <stop offset="100%" stopColor={palette.skyBottom} />
          </linearGradient>
        </defs>

        <rect width="112" height="76" fill={`url(#${gradId})`} />
        <circle cx="66" cy="34" r="11" fill={palette.sun} opacity="0.84" />

        <path
          d="M0 53 Q30 42 58 50 T112 46 L112 76 L0 76 Z"
          fill={palette.hillBack}
          opacity="0.82"
        />
        <path
          d="M0 60 Q38 51 74 58 T112 55 L112 76 L0 76 Z"
          fill={palette.hillFront}
        />

        {(palette.variant === "sunset-couple" ||
          palette.variant === "twilight" ||
          palette.variant === "violet-dusk") && (
          <g fill={palette.hillFront}>
            <circle cx="50" cy="48" r="3.8" />
            <path d="M44.5 62 C44.5 54 55.5 54 55.5 62 Z" />
            <circle cx="62" cy="49.5" r="3.5" />
            <path d="M57 62 C57 55 67 55 67 62 Z" />
          </g>
        )}

        {palette.variant === "blossom" && (
          <g fill="#fff8fb" opacity="0.88">
            <circle cx="24" cy="24" r="6" />
            <circle cx="33" cy="20" r="4.8" />
            <circle cx="80" cy="28" r="6.2" />
            <circle cx="89" cy="23" r="4.4" />
            <circle cx="52" cy="40" r="5" />
          </g>
        )}

        {palette.variant === "daisies" && (
          <g>
            <circle cx="30" cy="36" r="7" fill="#ffffff" opacity="0.92" />
            <circle cx="30" cy="36" r="2.8" fill="#e8b838" />
            <circle cx="76" cy="44" r="6.2" fill="#ffffff" opacity="0.9" />
            <circle cx="76" cy="44" r="2.5" fill="#e8b838" />
            <circle cx="54" cy="26" r="5" fill="#ffffff" opacity="0.85" />
            <circle cx="54" cy="26" r="2" fill="#e8b838" />
          </g>
        )}
      </svg>
    </span>
  );
}

function HeroGoldenNoteArtwork() {
  return (
    <div className="ext-hero-note-wrap" aria-hidden="true">
      <svg viewBox="0 0 180 120" fill="none" className="ext-hero-note-svg">
        <defs>
          <radialGradient id="ext-hero-glow" cx="50%" cy="68%" r="48%">
            <stop offset="0%" stopColor="#f6d28b" stopOpacity="0.45" />
            <stop offset="55%" stopColor="#c7954b" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#c7954b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ext-note-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fff3d1" />
            <stop offset="48%" stopColor="#e8bf74" />
            <stop offset="100%" stopColor="#a77734" />
          </linearGradient>
          <linearGradient id="ext-disc-gold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#705128" stopOpacity="0.25" />
            <stop offset="50%" stopColor="#f3cd86" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#705128" stopOpacity="0.25" />
          </linearGradient>
        </defs>

        <ellipse cx="90" cy="84" rx="76" ry="32" fill="url(#ext-hero-glow)" />
        <ellipse
          cx="90"
          cy="94"
          rx="54"
          ry="10"
          fill="rgba(229, 184, 112, 0.14)"
          stroke="url(#ext-disc-gold)"
          strokeWidth="1.2"
        />
        <ellipse cx="90" cy="94" rx="34" ry="5.5" fill="rgba(248, 217, 152, 0.18)" />

        {/* 3D Golden Eighth-Note Pair */}
        <path
          d="M78 73V29L114 21V65"
          stroke="url(#ext-note-gold)"
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M78 39L114 31"
          stroke="url(#ext-note-gold)"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <ellipse
          cx="70"
          cy="74"
          rx="11"
          ry="8.2"
          transform="rotate(-16 70 74)"
          fill="url(#ext-note-gold)"
        />
        <ellipse
          cx="106"
          cy="66"
          rx="11"
          ry="8.2"
          transform="rotate(-16 106 66)"
          fill="url(#ext-note-gold)"
        />

        {/* 4-point Champagne Sparkles */}
        <path d="M40 58L42 63L47 65L42 67L40 72L38 67L33 65L38 63Z" fill="#f7dca0" opacity="0.85" />
        <path d="M138 38L139.6 42L143.5 43.5L139.6 45L138 49L136.4 45L132.5 43.5L136.4 42Z" fill="#f7dca0" opacity="0.9" />
        <circle cx="52" cy="40" r="2" fill="#fce4b2" opacity="0.65" />
        <circle cx="132" cy="70" r="1.8" fill="#fce4b2" opacity="0.55" />
      </svg>
    </div>
  );
}

function CatalogSilkBackdrop() {
  return (
    <svg
      className="ext-catalog-silk"
      viewBox="0 0 920 200"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ext-silk-grad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#d9aa62" stopOpacity="0" />
          <stop offset="35%" stopColor="#e5bb76" stopOpacity="0.34" />
          <stop offset="68%" stopColor="#f5d596" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#c5934b" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M-20 42 C180 185, 420 198, 690 120 C795 90, 868 62, 940 34"
        stroke="url(#ext-silk-grad)"
        strokeWidth="2.2"
        fill="none"
      />
      <path
        d="M-20 96 C210 196, 480 184, 750 96 C830 70, 888 52, 940 44"
        stroke="url(#ext-silk-grad)"
        strokeWidth="1.3"
        opacity="0.7"
        fill="none"
      />
      <path
        d="M110 185 C340 128, 560 156, 930 88"
        stroke="url(#ext-silk-grad)"
        strokeWidth="1"
        opacity="0.5"
        fill="none"
      />
    </svg>
  );
}

interface TvControlWorkspaceProps {
  song: Song | null;
  currentSinger: string;
  queue: QueueEntry[];
  historyCount: number;
  tvActive: boolean;
  darkTheme: boolean;
  panel: ExternalPanelKey;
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
  onSelectPanel: (panel: ExternalPanelKey) => void;
  onToggleTheme: () => void;
  onQueryChange: (value: string) => void;
  onSearchYouTube: (queryOverride?: string) => void;
  onLoadMoreYouTube: () => void;
  onFilterChange: (filter: KaraokeFilter) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onVolume: (value: number) => void;
  onToggleMute: () => void;
  onSeek: (value: number) => void;
  onYouTubeTimeUpdate: (time: number, duration: number, playbackSessionId: number) => void;
  onYouTubeEnded: (playbackSessionId: number) => void;
  onYouTubeError: (message: string, code?: number, videoId?: string) => void;
  onAdd: (song: Song, requestedBy?: string) => void;
  onPlaySongNow: (song: Song, singer?: string) => void;
  onPlayFromQueue: (id: string) => void;
  onReorderQueue: (nextQueue: QueueEntry[]) => void;
  onRemoveQueue: (id: string) => void;
  onClearQueue: (confirmed?: boolean) => void;
  onNavigate: (view: "settings") => void;
  onOpenHistory: () => void;
  onOpenTv: () => void;
  onFullscreen: () => void;
  onCloseTv: () => void;
}

export function TvControlWorkspace({
  song,
  currentSinger,
  queue,
  historyCount,
  tvActive,
  darkTheme,
  panel,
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
  onSelectPanel,
  onToggleTheme,
  onQueryChange,
  onSearchYouTube,
  onLoadMoreYouTube,
  onFilterChange,
  onTogglePlay,
  onNext,
  onVolume,
  onToggleMute,
  onSeek,
  onYouTubeTimeUpdate,
  onYouTubeEnded,
  onYouTubeError,
  onAdd,
  onPlaySongNow,
  onPlayFromQueue,
  onReorderQueue,
  onRemoveQueue,
  onClearQueue,
  onNavigate,
  onOpenHistory,
  onOpenTv,
  onFullscreen,
  onCloseTv,
}: TvControlWorkspaceProps) {
  const [voiceFilter, setVoiceFilter] = useState<VoiceFilter>("all");
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [quickSingerName, setQuickSingerName] = useState("");
  const [quickSingerTable, setQuickSingerTable] = useState("");
  const [dragQueueId, setDragQueueId] = useState<string | null>(null);
  const [dragOverQueueId, setDragOverQueueId] = useState<string | null>(null);

  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [volumePopoverOpen, setVolumePopoverOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const roomMenuRef = useRef<HTMLDivElement>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);

  const progress =
    song && song.duration > 0 ? Math.min(100, (time / song.duration) * 100) : 0;

  const queuedIds = useMemo(
    () => new Set(queue.map((entry) => entry.song.id)),
    [queue],
  );

  const q = normalize(query);

  const results = useMemo(() => {
    const eligible = youtubeResults.filter((item) =>
      isSongEligibleForKaraoke(item),
    );
    const byVoice =
      voiceFilter === "all"
        ? eligible
        : eligible.filter((item) => item.voice === voiceFilter);

    if (!q) return byVoice;
    return byVoice.filter((item) =>
      normalize(`${item.title} ${item.artist} ${item.code}`).includes(q),
    );
  }, [youtubeResults, voiceFilter, q]);

  useEffect(() => {
    setVoiceFilter("all");
  }, [youtubeResults]);

  // Global Ctrl+K / Cmd+K shortcut to focus search bar
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (panel !== "catalog") onSelectPanel("catalog");
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panel, onSelectPanel]);

  useEffect(() => {
    if (!roomMenuOpen && !volumePopoverOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        roomMenuOpen &&
        roomMenuRef.current &&
        !roomMenuRef.current.contains(target)
      ) {
        setRoomMenuOpen(false);
      }
      if (
        volumePopoverOpen &&
        volumePopoverRef.current &&
        !volumePopoverRef.current.contains(target)
      ) {
        setVolumePopoverOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [roomMenuOpen, volumePopoverOpen]);

  const featuredRowId =
    song?.id ?? selectedSongId ?? results[0]?.id ?? null;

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

  function handleCycleQueueOrder(index: number) {
    if (queue.length < 2) return;
    const copy = [...queue];
    const targetIndex = index === 0 ? 1 : index - 1;
    [copy[index], copy[targetIndex]] = [copy[targetIndex], copy[index]];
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

  function resolveQuickSingerLabel(): string | undefined {
    const name = quickSingerName.trim();
    const table = quickSingerTable.trim();
    if (!name && !table) return undefined;
    if (name && table) return `${name} · ${table}`;
    return name || table;
  }

  function handleAddWithQuickSinger(targetSong: Song) {
    const label = resolveQuickSingerLabel();
    onAdd(targetSong, label);
    if (label) {
      setQuickSingerName("");
      setQuickSingerTable("");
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
    }
  }

  const volumeLevel = muted ? 0 : volume;
  const VolumeIcon =
    volumeLevel === 0 ? VolumeX : volumeLevel < 45 ? Volume1 : Volume2;

  const tvScreenStatus = song
    ? isPlaying
      ? `Đang phát: ${song.title}`
      : `Tạm dừng: ${song.title}`
    : "Màn hình chào mừng";

  function handleTryPopularSearch() {
    const popularQuery = "nhạc đám cưới";
    onQueryChange(popularQuery);
    onSearchYouTube(popularQuery);
  }

  return (
    <div className="ext-stage-page">
      {/* Top Status & Mode Header */}
      <header className="ext-topbar" aria-label="Thanh trạng thái màn hình TV">
        <div className="ext-topbar-left">
          <button
            type="button"
            className="ext-connected-pill"
            onClick={() => {
              if (!tvActive) onOpenTv();
            }}
            title={tvActive ? "Màn hình TV đang hoạt động" : "Bấm để mở màn hình TV"}
          >
            <span
              className={`ext-green-dot${tvActive ? "" : " is-idle"}`}
              aria-hidden="true"
            />
            <span>{tvActive ? "TV đã kết nối" : "Mở màn hình TV"}</span>
          </button>

          <span className="ext-topbar-sep" aria-hidden="true" />

          <div className="ext-room-wrap" ref={roomMenuRef}>
            <button
              type="button"
              className="ext-room-btn"
              onClick={() => setRoomMenuOpen((open) => !open)}
              aria-expanded={roomMenuOpen}
            >
              <Monitor size={15} strokeWidth={1.85} />
              <span>Chế độ điều khiển</span>
              <ChevronDown size={14} strokeWidth={1.9} />
            </button>

            {roomMenuOpen && (
              <div className="ext-dropdown" role="menu">
                <div className="ext-dropdown-head">
                  <span>Màn hình TV lớn</span>
                  <strong>{tvScreenStatus}</strong>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRoomMenuOpen(false);
                    onOpenHistory();
                  }}
                >
                  <History size={15} />
                  <span>Lịch sử đã hát ({historyCount})</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRoomMenuOpen(false);
                    onNavigate("settings");
                  }}
                >
                  <Settings2 size={15} />
                  <span>Cài đặt TV</span>
                </button>
              </div>
            )}
          </div>

        </div>

        <div className="ext-topbar-right">
          <button
            type="button"
            className="ext-icon-circle"
            onClick={onToggleTheme}
            title={
              darkTheme
                ? "Chuyển sang giao diện Sáng"
                : "Chuyển sang giao diện Tối sân khấu"
            }
            aria-label="Đổi giao diện sáng tối"
          >
            {darkTheme ? (
              <Sun size={16} strokeWidth={1.85} />
            ) : (
              <Moon size={16} strokeWidth={1.85} />
            )}
          </button>

          <button
            type="button"
            className="ext-fullscreen-pill"
            onClick={onFullscreen}
          >
            <Maximize size={14} strokeWidth={1.9} />
            <span>Chế độ toàn màn hình</span>
          </button>

          {tvActive && (
            <button
              type="button"
              className="ext-close-tv-btn"
              onClick={onCloseTv}
              title="Ẩn / Tắt màn hình TV"
              aria-label="Ẩn màn hình TV"
            >
              <X size={16} strokeWidth={1.9} />
            </button>
          )}
        </div>
      </header>

      {/* Main 2-Column Body */}
      <div className="ext-body-grid">
        {/* Left Main Container: Song Catalog OR Full Queue View */}
        {panel === "catalog" ? (
          <section className="ext-main-card" aria-label="Kho bài hát">
            <form
              className="ext-search-bar"
              onSubmit={(event) => {
                event.preventDefault();
                onSearchYouTube();
              }}
            >
              {youtubeLoading ? (
                <Loader2 size={18} strokeWidth={1.9} className="yt-spin" />
              ) : (
                <Search size={18} strokeWidth={1.9} />
              )}
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="Tìm kiếm tên bài hát, ca sĩ (nhấn Enter)..."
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
                  <X size={14} />
                </button>
              )}
              <button
                type="submit"
                className="ext-yt-submit-btn"
                disabled={youtubeLoading}
              >
                <Search size={14} strokeWidth={2} />
                <span>Tìm</span>
              </button>
              <kbd
                className="ext-kbd"
                onClick={() => searchInputRef.current?.focus()}
              >
                Ctrl + K
              </kbd>
            </form>

            {youtubeError && (
              <div className="yt-error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={2} />
                <span>{youtubeError}</span>
              </div>
            )}

            <div className="ext-genre-pills" role="group" aria-label="Thể loại gợi ý Karaoke">
              {PRIMARY_FILTERS.map((item) => {
                const Icon = item.icon;
                const active = !query.trim() && filter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`ext-pill${active ? " active" : ""}`}
                    onClick={() => {
                      onFilterChange(item.key);
                      onQueryChange("");
                      onSearchYouTube(item.searchQuery);
                    }}
                  >
                    <Icon size={14} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {youtubeResults.length > 0 && (
              <div className="ext-genre-pills" role="group" aria-label="Lọc theo tông giọng">
                {(
                  [
                    { key: "all", label: `Tất cả (${youtubeResults.length})` },
                    { key: "Nam", label: "Tone Nam" },
                    { key: "Nữ", label: "Tone Nữ" },
                    { key: "Song ca", label: "Song ca" },
                  ] as Array<{ key: VoiceFilter; label: string }>
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`ext-pill${voiceFilter === item.key ? " active" : ""}`}
                    onClick={() => setVoiceFilter(item.key)}
                  >
                    <Mic size={13} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}

            {youtubeResults.length > 0 && (
              <div className="ext-singer-assign-bar" aria-label="Gán tên người hát khi thêm bài">
                <Mic size={14} strokeWidth={1.9} className="ext-singer-assign-icon" />
                <input
                  type="text"
                  className="ext-singer-input"
                  value={quickSingerName}
                  onChange={(e) => setQuickSingerName(e.target.value)}
                  placeholder="Tên người hát (tuỳ chọn)"
                  maxLength={50}
                  aria-label="Tên người hát khi thêm bài"
                />
                <input
                  type="text"
                  className="ext-singer-input ext-singer-input--table"
                  value={quickSingerTable}
                  onChange={(e) => setQuickSingerTable(e.target.value)}
                  placeholder="Bàn (VD: Bàn 5)"
                  maxLength={24}
                  aria-label="Số bàn khi thêm bài"
                />
                {(quickSingerName || quickSingerTable) && (
                  <button
                    type="button"
                    className="ext-singer-clear"
                    onClick={() => {
                      setQuickSingerName("");
                      setQuickSingerTable("");
                    }}
                    title="Xoá tên người hát"
                    aria-label="Xoá tên người hát"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            {youtubeLoading ? (
              <div className="ext-empty-state ext-empty-hero">
                <Loader2 size={30} strokeWidth={1.7} className="yt-spin" />
                <strong>Đang tìm kiếm bài hát...</strong>
                <p>Đang tải danh sách bài hát karaoke phù hợp.</p>
              </div>
            ) : results.length === 0 ? (
              <div className="ext-empty-state ext-empty-hero">
                <HeroGoldenNoteArtwork />
                <strong>
                  {youtubeResults.length > 0
                    ? "Không có bản thu đúng tông này"
                    : youtubeHasSearched
                      ? EMPTY_KARAOKE_SEARCH_MESSAGE
                      : "Bắt đầu tìm kiếm bài hát"}
                </strong>
                <p>
                  {youtubeResults.length > 0
                    ? "Chọn “Tất cả” để xem toàn bộ kết quả Karaoke vừa tìm."
                    : youtubeHasSearched
                      ? "Thử nhập tên bài hát kèm ca sĩ hoặc chọn một thể loại gợi ý phía trên."
                      : "Nhập tên bài hát hoặc ca sĩ để tìm kiếm bản Karaoke khả dụng."}
                </p>
                {youtubeResults.length > 0 ? (
                  <button
                    type="button"
                    className="ext-popular-cta"
                    onClick={() => setVoiceFilter("all")}
                  >
                    <span>Xem tất cả ({youtubeResults.length})</span>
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
                <CatalogSilkBackdrop />
              </div>
            ) : (
              <div className="ext-song-rows ext-song-rows--scroll">
                {results.map((item) => {
                  const isPlayingThis = song?.id === item.id;
                  const isFeatured = featuredRowId === item.id;
                  const isQueued = queuedIds.has(item.id);

                  return (
                    <div
                      key={item.id}
                      className={`ext-song-row${
                        isFeatured ? " is-featured" : ""
                      }${isPlayingThis ? " is-playing" : ""}`}
                      onClick={() => setSelectedSongId(item.id)}
                    >
                      {isFeatured && (
                        <span className="ext-row-eq" aria-hidden="true">
                          <AudioLines size={17} strokeWidth={2.1} />
                        </span>
                      )}

                      <button
                        type="button"
                        className="ext-song-main"
                        onClick={() => {
                          setSelectedSongId(item.id);
                          handlePlayWithQuickSinger(item);
                        }}
                        title={`Phát ngay lên TV: ${item.title}`}
                      >
                        {item.thumbnailUrl ? (
                          <span className="ext-song-thumb" aria-hidden="true">
                            <img src={item.thumbnailUrl} alt="" loading="lazy" />
                          </span>
                        ) : (
                          <SongArtwork songId={item.id} />
                        )}
                        <span className="ext-song-titles">
                          <strong>{item.title}</strong>
                          <span className="ext-song-subline">
                            <span>{item.artist}</span>
                            <span className="ext-voice-tag">
                              {item.voice === "Song ca"
                                ? "Song ca"
                                : `Tone ${item.voice}`}
                            </span>
                            {item.key && item.key !== "C" && (
                              <span className="ext-key-tag">{item.key}</span>
                            )}
                          </span>
                        </span>
                      </button>

                      <span className="ext-song-duration">
                        {formatTime(item.duration)}
                      </span>

                      <div className="ext-row-actions">
                        <button
                          type="button"
                          className="ext-play-now-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isPlayingThis) onTogglePlay();
                            else handlePlayWithQuickSinger(item);
                          }}
                          title={isPlayingThis ? "Tạm dừng / Phát tiếp" : "Hát ngay"}
                          aria-label={
                            isPlayingThis
                              ? "Tạm dừng / Phát tiếp"
                              : `Hát ngay ${item.title}`
                          }
                        >
                          {isPlayingThis && isPlaying ? (
                            <Pause size={13} fill="currentColor" strokeWidth={0} />
                          ) : (
                            <Play
                              size={13}
                              fill="currentColor"
                              strokeWidth={0}
                              style={{ marginLeft: 1 }}
                            />
                          )}
                        </button>

                        <button
                          type="button"
                          className={`ext-add-queue-btn${
                            isQueued ? " is-queued" : ""
                          }${isPlayingThis ? " is-live" : ""}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isPlayingThis) {
                              onTogglePlay();
                            } else if (!isQueued) {
                              handleAddWithQuickSinger(item);
                            }
                          }}
                          disabled={isQueued && !isPlayingThis}
                        >
                          <span className="ext-btn-play-dot" aria-hidden="true">
                            {isPlayingThis && isPlaying ? (
                              <Pause size={9} fill="currentColor" strokeWidth={0} />
                            ) : isQueued ? (
                              <Check size={10} strokeWidth={2.8} />
                            ) : (
                              <Plus size={10} strokeWidth={2.8} />
                            )}
                          </span>
                          <span>
                            {isPlayingThis
                              ? isPlaying
                                ? "Đang phát"
                                : "Tiếp tục"
                              : isQueued
                                ? "Đã xếp"
                                : "Hàng chờ"}
                          </span>
                        </button>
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
                          : "Tải thêm kết quả Karaoke"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {results.length > 0 && (
              <footer className="ext-catalog-footer">
                <span className="ext-footer-count">
                  {`Đang hiển thị ${results.length} bài hát Karaoke`}
                </span>
                <span className="ext-footer-hint">
                  Bấm vào bài để hát ngay · Bấm “Hàng chờ” để xếp lượt
                </span>
              </footer>
            )}
          </section>
        ) : (
          <section className="ext-main-card" aria-label="Quản lý hàng chờ">
            <div className="ext-queue-full-head">
              <div className="ext-queue-full-title">
                <button
                  type="button"
                  className="ext-back-btn"
                  onClick={() => onSelectPanel("catalog")}
                >
                  <ArrowLeft size={15} />
                  <span>Kho bài hát</span>
                </button>
                <h2>Hàng chờ biểu diễn ({queue.length})</h2>
              </div>

              {queue.length > 0 && (
                <button
                  type="button"
                  className="ext-clear-queue-btn"
                  onClick={() => onClearQueue()}
                >
                  <Trash2 size={14} />
                  <span>Xoá tất cả</span>
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="ext-empty-state">
                <ListMusic size={26} strokeWidth={1.5} />
                <strong>Hàng chờ hiện đang trống</strong>
                <p>Chọn bài từ Kho bài hát để xếp lịch biểu diễn lên TV.</p>
                <button
                  type="button"
                  className="ext-pill active"
                  onClick={() => onSelectPanel("catalog")}
                >
                  <Plus size={14} />
                  <span>Chọn bài hát ngay</span>
                </button>
              </div>
            ) : (
              <div className="ext-song-rows">
                {queue.map((entry, index) => (
                  <div
                    key={entry.id}
                    className={`ext-song-row ext-queue-draggable${
                      dragQueueId === entry.id ? " is-dragging" : ""
                    }${dragOverQueueId === entry.id ? " is-drag-over" : ""}`}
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
                        title="Kéo thả để đổi thứ tự hàng chờ"
                        aria-hidden="true"
                      >
                        <GripVertical size={15} />
                      </span>
                    )}
                    <span className="ext-mini-q-num">{index + 1}</span>

                    <button
                      type="button"
                      className="ext-song-main"
                      onClick={() => onPlayFromQueue(entry.id)}
                      title={`Phát ngay ${entry.song.title}`}
                    >
                      <SongArtwork songId={entry.song.id} />
                      <span className="ext-song-titles">
                        <strong>{entry.song.title}</strong>
                        <span>
                          {entry.song.artist}
                          {entry.requestedBy &&
                          entry.requestedBy !== "Sân khấu chính"
                            ? ` · ${entry.requestedBy}`
                            : ""}
                        </span>
                      </span>
                    </button>

                    <span className="ext-song-duration">
                      {formatTime(entry.song.duration)}
                    </span>

                    <div className="ext-full-q-actions">
                      <button
                        type="button"
                        className="ext-add-queue-btn"
                        onClick={() => onPlayFromQueue(entry.id)}
                      >
                        <span className="ext-btn-play-dot" aria-hidden="true">
                          <Play
                            size={9}
                            fill="currentColor"
                            strokeWidth={0}
                            style={{ marginLeft: 1 }}
                          />
                        </span>
                        <span>Phát lên TV</span>
                      </button>

                      {queue.length > 1 && (
                        <button
                          type="button"
                          className="ext-q-icon-btn"
                          onClick={() => handleCycleQueueOrder(index)}
                          title={
                            index === 0 ? "Đổi xuống dưới" : "Đưa lên trước"
                          }
                        >
                          <ChevronsUpDown size={15} />
                        </button>
                      )}

                      <button
                        type="button"
                        className="ext-q-icon-btn"
                        onClick={() => onRemoveQueue(entry.id)}
                        title="Xoá khỏi hàng chờ"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Right Column: 3 Stacked Cards (Đang phát, Hàng chờ, Lời chúc) */}
        <aside className="ext-right-stack" aria-label="Bàn điều khiển phát nhạc">
          {/* Card 1: Đang phát */}
          <section className="ext-side-card ext-now-card">
            <div className="ext-side-head">
              <div className="ext-side-title">
                <AudioLines size={18} strokeWidth={2.1} />
                <h2>Đang phát</h2>
              </div>

              <span className="ext-tv-connected-chip">
                <CheckCircle2 size={13} strokeWidth={2.2} />
                <span>{tvActive ? "Đang kết nối TV" : "Phát trực tiếp"}</span>
              </span>
            </div>

            {!tvActive && song?.youtubeVideoId && isSongEligibleForKaraoke(song) && (
              <div className="ext-local-yt-stage">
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
                />
              </div>
            )}

            <div className="ext-now-hero">
              <div className="ext-now-thumb">
                {song?.thumbnailUrl ? (
                  <img src={song.thumbnailUrl} alt="" />
                ) : song ? (
                  <SongArtwork songId={song.id} />
                ) : (
                  <div className="ext-now-thumb-empty" aria-hidden="true">
                    <AudioLines size={24} strokeWidth={1.8} />
                  </div>
                )}
              </div>

              <div className="ext-now-meta">
                <strong>{song ? song.title : "Chưa có bài đang phát"}</strong>
                <span>
                  {song
                    ? currentSinger && currentSinger !== "Sân khấu chính"
                      ? `${song.artist} · ${currentSinger}`
                      : song.artist
                    : "Chọn một bài hát để phát lên TV"}
                </span>
                <div className={`ext-now-live-tag${song && isPlaying ? " is-live" : ""}`}>
                  <span className="ext-now-play-dot" aria-hidden="true">
                    <Play size={8} fill="currentColor" strokeWidth={0} style={{ marginLeft: 1 }} />
                  </span>
                  <span>
                    {song
                      ? isPlaying
                        ? "Đang phát trên TV"
                        : "Đang tạm dừng"
                      : "Sẵn sàng trình chiếu"}
                  </span>
                </div>
              </div>
            </div>

            <div className="ext-seek-wrap">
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
              <div className="ext-seek-times">
                <span>
                  {song
                    ? `${formatTime(time)} / ${formatTime(song.duration)}`
                    : "00:00 / 00:00"}
                </span>
              </div>
            </div>

            <div className="ext-transport-row">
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

              <div className="ext-vol-wrap" ref={volumePopoverRef}>
                <button
                  type="button"
                  className={`ext-ctrl-btn is-aux${
                    volumePopoverOpen ? " active" : ""
                  }`}
                  onClick={() => setVolumePopoverOpen((open) => !open)}
                  title="Âm lượng"
                  aria-label="Âm lượng"
                >
                  <VolumeIcon size={16} strokeWidth={1.9} />
                </button>

                {volumePopoverOpen && (
                  <div className="ext-vol-popover">
                    <button
                      type="button"
                      onClick={onToggleMute}
                      aria-label={muted ? "Bật tiếng" : "Tắt tiếng"}
                    >
                      <VolumeIcon size={15} />
                    </button>
                    <input
                      type="range"
                      className="ext-seek-slider"
                      min={0}
                      max={100}
                      value={volumeLevel}
                      onChange={(event) => onVolume(Number(event.target.value))}
                      style={{ "--p": `${volumeLevel}%` } as CSSProperties}
                      aria-label="Thanh âm lượng"
                    />
                    <span>{volumeLevel}%</span>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* The full queue panel already lists every queued song. */}
          {panel !== "queue" && (
            <section className="ext-side-card ext-mini-queue-card">
              <div className="ext-side-head">
                <div className="ext-side-title">
                  <ListMusic size={16} strokeWidth={1.95} />
                  <h3>Hàng chờ ({queue.length})</h3>
                </div>

                <button
                  type="button"
                  className="ext-side-link"
                  onClick={() => onSelectPanel("queue")}
                >
                  Xem tất cả →
                </button>
              </div>

              {queue.length === 0 ? (
                <p className="ext-mini-empty">
                  Chưa có bài trong hàng chờ. Bấm “Thêm vào hàng chờ” để xếp bài.
                </p>
              ) : (
                <div className="ext-mini-q-list">
                  {queue.slice(0, 3).map((entry, index) => (
                    <div
                      key={entry.id}
                      className={`ext-mini-q-row${
                        dragQueueId === entry.id ? " is-dragging" : ""
                      }${dragOverQueueId === entry.id ? " is-drag-over" : ""}`}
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
                      <button
                        type="button"
                        className="ext-mini-q-thumb"
                        onClick={() => onPlayFromQueue(entry.id)}
                        title={`Phát ngay: ${entry.song.title}`}
                      >
                        {entry.song.thumbnailUrl ? (
                          <img src={entry.song.thumbnailUrl} alt="" />
                        ) : (
                          <SongArtwork songId={entry.song.id} />
                        )}
                      </button>

                      <button
                        type="button"
                        className="ext-mini-q-text"
                        onClick={() => onPlayFromQueue(entry.id)}
                        title={`Phát ngay: ${entry.song.title}`}
                      >
                        <strong>
                          {index + 1}. {entry.song.title}
                        </strong>
                        <span>{entry.song.artist}</span>
                      </button>

                      {index === 0 ? (
                        <span className="ext-next-pill">Tiếp theo</span>
                      ) : (
                        <button
                          type="button"
                          className="ext-mini-q-remove"
                          onClick={() => onRemoveQueue(entry.id)}
                          aria-label={`Xoá ${entry.song.title}`}
                          title="Xoá khỏi hàng chờ"
                        >
                          <X size={13} strokeWidth={2} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

        </aside>
      </div>
    </div>
  );
}
