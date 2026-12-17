import {
  Laptop,
  ListMusic,
  Monitor,
  MonitorOff,
  Music,
  Settings,
} from "lucide-react";
import type { ViewKey } from "../types";
import { RingsMark } from "./Brand";

export type ExternalPanelKey = "catalog" | "queue";

interface SidebarProps {
  view: ViewKey;
  externalPanel?: ExternalPanelKey;
  queueCount?: number;
  tvActive?: boolean;
  isExternalMode?: boolean;
  onSelectExternalPanel?: (panel: ExternalPanelKey) => void;
  onOpenTv?: () => void;
  onNavigate: (view: ViewKey) => void;
}

function FloralCornerArtwork() {
  return (
    <div className="ext-sidebar-artwork" aria-hidden="true">
      <div className="ext-happy-wedding">
        <span>Happy</span>
        <span>Wedding</span>
        <svg
          className="ext-happy-swirl"
          viewBox="0 0 120 22"
          fill="none"
        >
          <path
            d="M8 14 C34 18, 48 16, 56 10 C58 7, 55 4, 53 7 C51 10, 56 14, 60 16 C64 14, 69 10, 67 7 C65 4, 62 7, 64 10 C72 16, 86 18, 112 12"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <svg
        className="ext-floral-svg"
        viewBox="0 0 190 175"
        fill="none"
      >
        {/* Soft eucalyptus & rose leaves */}
        <g opacity="0.72">
          <path
            d="M-6 142 C18 118, 44 114, 64 122 C44 136, 18 146, -6 142 Z"
            fill="#5d5343"
          />
          <path
            d="M28 176 C36 146, 64 130, 92 132 C76 154, 52 172, 28 176 Z"
            fill="#4c4436"
          />
          <path
            d="M6 108 C14 84, 34 70, 52 68 C46 90, 28 104, 6 108 Z"
            fill="#695d4b"
          />
        </g>

        {/* Baby's breath sprigs */}
        <g stroke="#cbbba3" strokeWidth="0.9" opacity="0.65">
          <path d="M18 116 C26 90, 42 66, 56 50" />
          <path d="M36 92 C48 84, 58 78, 68 74" />
          <path d="M58 144 C78 134, 96 128, 112 128" />
        </g>
        <g fill="#f4ece0" opacity="0.82">
          <circle cx="56" cy="49" r="2.2" />
          <circle cx="49" cy="56" r="1.8" />
          <circle cx="62" cy="57" r="1.7" />
          <circle cx="69" cy="73" r="2.1" />
          <circle cx="63" cy="80" r="1.6" />
          <circle cx="112" cy="127" r="2" />
          <circle cx="104" cy="122" r="1.6" />
          <circle cx="98" cy="134" r="1.7" />
          <circle cx="22" cy="68" r="1.8" />
          <circle cx="14" cy="76" r="2.1" />
        </g>

        {/* Main ivory rose bloom */}
        <g transform="translate(26, 112)">
          <circle cx="0" cy="0" r="28" fill="#dfd2c0" />
          <circle cx="-2" cy="-2" r="23" fill="#ece1d1" />
          <path
            d="M-16 -6 C-8 -20, 14 -18, 18 -3 C20 12, 4 20, -10 15 C-20 10, -21 1, -16 -6 Z"
            fill="#f7efe3"
          />
          <path
            d="M-9 -4 C-4 -12, 9 -11, 11 -2 C12 7, 2 12, -6 9 C-12 6, -12 0, -9 -4 Z"
            fill="#e5d5c1"
          />
          <path
            d="M-4 -2 C-1 -6, 5 -5, 6 0 C6 4, 1 6, -3 4 Z"
            fill="#fbf6ee"
          />
        </g>

        {/* Secondary lower rose bloom */}
        <g transform="translate(64, 148)">
          <circle cx="0" cy="0" r="22" fill="#d8c9b5" />
          <circle cx="-1" cy="-2" r="17" fill="#eadfce" />
          <path
            d="M-11 -4 C-5 -14, 10 -12, 12 -2 C13 8, 2 13, -7 10 Z"
            fill="#f7f0e6"
          />
          <circle cx="0" cy="-1" r="5" fill="#e1cfb9" />
        </g>

        {/* Soft bud */}
        <g transform="translate(6, 152)">
          <circle cx="0" cy="0" r="16" fill="#d3c3ae" />
          <circle cx="1" cy="-1" r="12" fill="#efe5d7" />
        </g>
      </svg>
    </div>
  );
}

export function Sidebar({
  view,
  externalPanel = "catalog",
  queueCount = 0,
  tvActive = false,
  isExternalMode = false,
  onSelectExternalPanel,
  onOpenTv,
  onNavigate,
}: SidebarProps) {
  return (
    <aside className="sidebar sidebar--ext">
      <div className="sidebar-brand sidebar-brand--ext">
        <div className="brand brand--ext">
          <RingsMark className="brand-mark" />
          <div className="brand-text">
            <span className="brand-name">ViKara</span>
            <span className="brand-sub brand-sub--lined">
              <i aria-hidden="true" />
              WEDDING
              <i aria-hidden="true" />
            </span>
          </div>
        </div>
      </div>

      <nav className="sidebar-nav sidebar-nav--ext" aria-label="Điều hướng chính">
        <button
          type="button"
          className={`nav-item${view === "karaoke" && externalPanel === "catalog" ? " active" : ""}`}
          onClick={() => onSelectExternalPanel?.("catalog")}
          aria-current={view === "karaoke" && externalPanel === "catalog" ? "page" : undefined}
        >
          <Music size={18} strokeWidth={1.85} />
          <span className="nav-item-label">Kho bài hát</span>
        </button>

        <button
          type="button"
          className={`nav-item${view === "karaoke" && externalPanel === "queue" ? " active" : ""}`}
          onClick={() => onSelectExternalPanel?.("queue")}
          aria-current={view === "karaoke" && externalPanel === "queue" ? "page" : undefined}
        >
          <ListMusic size={18} strokeWidth={1.85} />
          <span className="nav-item-label">Hàng chờ</span>
          {queueCount > 0 && (
            <span className="nav-item-badge">{queueCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`nav-item${view === "settings" ? " active" : ""}`}
          onClick={() => onNavigate("settings")}
          aria-current={view === "settings" ? "page" : undefined}
        >
          <Settings size={18} strokeWidth={1.85} />
          <span className="nav-item-label">Cài đặt</span>
        </button>
      </nav>

      <div className="ext-sidebar-bottom">
        <FloralCornerArtwork />

        {isExternalMode ? (
          <button
            type="button"
            className="ext-tv-status-pill"
            onClick={() => (tvActive ? onNavigate("settings") : onOpenTv?.())}
            title={tvActive ? "Cài đặt màn hình TV" : "Bấm để mở màn hình TV"}
          >
            <span className="ext-tv-status-row is-primary">
              <span
                className={`ext-tv-status-dot${tvActive ? "" : " is-idle"}`}
                aria-hidden="true"
              />
              <strong>{tvActive ? "Đã kết nối TV" : "Mở màn hình TV"}</strong>
            </span>
            <span className="ext-tv-status-row is-sub">
              <Monitor size={12} strokeWidth={1.9} />
              <span>{tvActive ? "Sẵn sàng trình chiếu" : "Bấm để trình chiếu"}</span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="ext-tv-status-pill is-desktop-mode"
            onClick={() => onNavigate("settings")}
            title="Chế độ máy tính · Bấm để mở Cài đặt màn hình"
          >
            <span className="ext-tv-status-row is-primary">
              <Laptop size={13} strokeWidth={2} className="dsk-sidebar-mode-icon" />
              <strong>Chế độ máy tính</strong>
            </span>
            <span className="ext-tv-status-row is-sub">
              <MonitorOff size={12} strokeWidth={1.9} />
              <span>Chưa kết nối màn hình ngoài</span>
            </span>
          </button>
        )}
      </div>
    </aside>
  );
}
