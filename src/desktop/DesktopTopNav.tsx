import {
  ArrowLeft,
  Database,
  History,
  Laptop,
  Maximize,
  MonitorOff,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Settings2,
  Sun,
  Volume2,
} from "lucide-react";
import type { DisplayMode } from "../classifyDisplayTopology";
import { RingsMark } from "../components/Brand";
import type { Song } from "../types";

export type DesktopPageKey = "stage" | "settings";
export type DesktopSettingsSection = "audio" | "system";

const SETTINGS_SECTIONS: Array<{
  key: DesktopSettingsSection;
  label: string;
  icon: typeof Volume2;
}> = [
  { key: "audio", label: "Âm thanh & Phát nhạc", icon: Volume2 },
  { key: "system", label: "Màn hình & Dữ liệu", icon: Database },
];

interface DesktopTopNavProps {
  page: DesktopPageKey;
  settingsSection: DesktopSettingsSection;
  displayMode: DisplayMode;
  darkTheme: boolean;
  theaterMode: boolean;
  queueCount: number;
  historyCount: number;
  song: Song | null;
  isPlaying: boolean;
  onNavigatePage: (page: DesktopPageKey) => void;
  onSelectSettingsSection: (section: DesktopSettingsSection) => void;
  onOpenDisplayCheck: () => void;
  onToggleTheater: () => void;
  onTogglePlay: () => void;
  onOpenHistory: () => void;
  onToggleTheme: () => void;
  onFullscreen: () => void;
}

export function DesktopTopNav({
  page,
  settingsSection,
  displayMode,
  darkTheme,
  theaterMode,
  queueCount,
  historyCount,
  song,
  isPlaying,
  onNavigatePage,
  onSelectSettingsSection,
  onOpenDisplayCheck,
  onToggleTheater,
  onTogglePlay,
  onOpenHistory,
  onToggleTheme,
  onFullscreen,
}: DesktopTopNavProps) {
  const screenStatusLabel =
    displayMode === "duplicate"
      ? "Nhân đôi màn hình (Duplicate)"
      : displayMode === "second-screen-only"
        ? "Chỉ màn hình thứ hai"
        : "Chưa kết nối TV ngoài";

  return (
    <header className="dsk-topbar" aria-label="Điều hướng Chế độ máy tính">
      <div className="dsk-topbar-left">
        <button
          type="button"
          className="dsk-brand-btn"
          onClick={() => onNavigatePage("stage")}
          title="Về Sân khấu Karaoke"
        >
          <RingsMark className="dsk-brand-rings" />
          <div className="dsk-brand-copy">
            <span className="dsk-brand-name">ViKara</span>
            <span className="dsk-brand-sub">WEDDING</span>
          </div>
        </button>

        <span className="ext-topbar-sep" aria-hidden="true" />

        <span className="dsk-mode-badge" title="Chế độ máy tính">
          <Laptop size={14} strokeWidth={2} />
          <span>Chế độ máy tính</span>
        </span>

        <button
          type="button"
          className="dsk-screen-status"
          onClick={onOpenDisplayCheck}
          title="Kiểm tra kết nối màn hình TV ngoài"
        >
          <MonitorOff size={13} strokeWidth={1.9} />
          <span>{screenStatusLabel}</span>
        </button>
      </div>

      {page === "settings" && (
        <nav
          className="dsk-settings-nav"
          aria-label="Nhóm cài đặt Chế độ máy tính"
        >
          {SETTINGS_SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = settingsSection === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`dsk-settings-nav-pill${active ? " active" : ""}`}
                aria-current={active ? "page" : undefined}
                aria-label={item.label}
                title={item.label}
                onClick={() => onSelectSettingsSection(item.key)}
              >
                <Icon size={14} strokeWidth={1.95} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <div className="dsk-topbar-right">
        {page === "settings" ? (
          <>
            {song && (
              <div className="dsk-mini-nowplaying" aria-label="Bài hát đang phát">
                <button
                  type="button"
                  className="dsk-mini-play-btn"
                  onClick={onTogglePlay}
                  title={isPlaying ? "Tạm dừng" : "Tiếp tục phát"}
                  aria-label={isPlaying ? "Tạm dừng" : "Tiếp tục phát"}
                >
                  {isPlaying ? (
                    <Pause size={12} fill="currentColor" strokeWidth={0} />
                  ) : (
                    <Play size={12} fill="currentColor" strokeWidth={0} />
                  )}
                </button>
                <span className="dsk-mini-song-title" title={song.title}>
                  {song.title}
                </span>
              </div>
            )}

            <button
              type="button"
              className="dsk-back-stage-btn"
              onClick={() => onNavigatePage("stage")}
              title="Quay lại Sân khấu Karaoke (Esc)"
            >
              <ArrowLeft size={15} strokeWidth={2.1} />
              <span>Quay lại Sân khấu</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`dsk-theater-pill${theaterMode ? " is-active" : ""}`}
            onClick={onToggleTheater}
            title={
              theaterMode
                ? "Mở lại Kho bài hát và Hàng chờ (Alt+T)"
                : "Ẩn danh sách bài hát để mở rộng sân khấu (Alt+T)"
            }
          >
            {theaterMode ? (
              <PanelRightOpen size={15} strokeWidth={1.95} />
            ) : (
              <PanelRightClose size={15} strokeWidth={1.95} />
            )}
            <span>{theaterMode ? "Mở Kho bài & Hàng chờ" : "Sân khấu rộng"}</span>
            {theaterMode && queueCount > 0 && (
              <span className="dsk-inline-count">{queueCount}</span>
            )}
          </button>
        )}

        <button
          type="button"
          className="dsk-top-action-btn"
          onClick={onOpenHistory}
          title={`Lịch sử đã hát (${historyCount})`}
          aria-label={`Lịch sử đã hát (${historyCount})`}
        >
          <History size={15} strokeWidth={1.9} />
          <span className="dsk-top-action-label">Lịch sử</span>
          {historyCount > 0 && (
            <span className="dsk-top-count">{historyCount}</span>
          )}
        </button>

        {page === "stage" && (
          <button
            type="button"
            className="dsk-top-action-btn"
            onClick={() => onNavigatePage("settings")}
            title="Cài đặt Chế độ máy tính"
          >
            <Settings2 size={15} strokeWidth={1.9} />
            <span className="dsk-top-action-label">Cài đặt</span>
          </button>
        )}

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
          title="Toàn màn hình"
          aria-label="Toàn màn hình"
        >
          <Maximize size={14} strokeWidth={1.9} />
          <span>Toàn màn hình</span>
        </button>
      </div>
    </header>
  );
}
