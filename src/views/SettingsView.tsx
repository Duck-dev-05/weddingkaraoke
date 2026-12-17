import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Database,
  Download,
  FileUp,
    History,
  Keyboard,
  ListMusic,
  Monitor,
  Trash2,
  Volume2,
} from "lucide-react";
import { AudioSettingsPanel } from "../components/AudioSettingsPanel";
import { DisplaySettingsPanel } from "../components/DisplaySettingsPanel";
import { PreEventReadinessCard } from "../components/PreEventReadinessCard";
import { QRGuestRequest } from "../components/QRGuestRequest";
import type { DisplayInfo, TvDisplayConfig } from "../externalDisplay";
import type {
  AppSettings,
  Song,
  ToastKind,
  WelcomeMediaStatus,
} from "../types";

export type SettingsTab = "display" | "playback" | "system" | "qr-guest";

const TABS: Array<{
  key: SettingsTab;
  label: string;
  description: string;
  icon: typeof Monitor;
}> = [
  {
    key: "display",
    label: "Màn Hình & TV",
    description:
      "Quản lý màn hình kết nối, chọn TV ngoài, cửa sổ trình chiếu, toàn màn hình và nội dung hiển thị.",
    icon: Monitor,
  },
  {
    key: "playback",
    label: "Âm thanh & Phát nhạc",
    description:
      "Âm lượng nhạc nền, tự động chuyển bài, ưu tiên tìm Karaoke và kiểm tra loa.",
    icon: Volume2,
  },
  {
    key: "system",
    label: "Sự kiện & Hệ thống",
    description:
      "Lịch sử biểu diễn, sao lưu sự kiện, quản lý hàng chờ và phím tắt điều khiển.",
    icon: Database,
  },
  {
    key: "qr-guest",
    label: "QR Khách mời",
    description:
      "Hiển thị QR cho khách gửi bài hát, khởi động/server máy chủ phần mềm.",
    icon: ListMusic,
  },
];

interface SettingsViewProps {
  databaseStatus: "checking" | "ready" | "error" | "browser" | "recovery-required";
  recoveryHasSqliteCopy: boolean;
  recoveryActionBusy: boolean;
  onKeepBrowserData: () => void;
  onUseSqliteData: () => void;
  settings: AppSettings;
  queueCount: number;
  historyCount: number;
  tvActive: boolean;
  externalTvOpen: boolean;
  tvFullscreen: boolean;
  lastDisplaySyncAt: string | null;
  currentSong: Song | null;
  isPlaying: boolean;
  externalDisplayAvailable: boolean;
  displays: DisplayInfo[];
  tvConfig: TvDisplayConfig;
  welcomeMediaStatus: WelcomeMediaStatus;
  onTvConfigChange: (patch: Partial<TvDisplayConfig>) => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onRecheckWelcomeMedia: () => Promise<void>;
  onClearQueue: (confirmed?: boolean) => void;
  onOpenHistory: () => void;
  onExportBackupJson: () => void;
  onImportBackupJson: (file: File) => void;
  onOpenTv: () => void;
  onReopenTv: () => void;
  onCloseTv: () => void;
  onSetTvFullscreen: (fullscreen: boolean) => void;
  onRefreshDisplays: () => Promise<boolean | null>;
  notify: (message: string, kind?: ToastKind) => void;
  onQrServerChange?: (lanIp: string, port: number) => void;
}

function ScopeTag({ label }: { label: string }) {
  return <span className="settings-scope-tag">{label}</span>;
}

export function SettingsView({
  databaseStatus,
  recoveryHasSqliteCopy,
  recoveryActionBusy,
  onKeepBrowserData,
  onUseSqliteData,
  settings,
  queueCount,
  historyCount,
  tvActive,
  externalTvOpen,
  tvFullscreen,
  lastDisplaySyncAt,
  currentSong,
  isPlaying,
  externalDisplayAvailable,
  displays,
  tvConfig,
  welcomeMediaStatus,
  onTvConfigChange,
  onSettingsChange,
  onRecheckWelcomeMedia,
  onClearQueue,
  onOpenHistory,
  onExportBackupJson,
  onImportBackupJson,
  onOpenTv,
  onReopenTv,
  onCloseTv,
  onSetTvFullscreen,
    onRefreshDisplays,
  notify,
  onQrServerChange,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>("display");
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);

  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setConfirmClearQueue(false);
  }, [tab]);

  useEffect(() => {
    if (databaseStatus === "recovery-required") setTab("system");
  }, [databaseStatus]);

  const activeTabMeta = TABS.find((item) => item.key === tab) ?? TABS[0];

  return (
    <div className="view-page">
      <header className="view-header">
        <div>
          <div className="view-eyebrow">Cài đặt hệ thống</div>
          <h1 className="view-title">{activeTabMeta.label}</h1>
          <p className="view-subtitle">{activeTabMeta.description}</p>
        </div>

        <div className="view-header-actions">
          <span className="status-pill">
            <Check size={14} strokeWidth={2} />
            {tab === "display"
              ? "Tự động lưu (riêng video cần bấm Lưu)"
              : "Tự động lưu & áp dụng ngay"}
          </span>
        </div>
      </header>

      <div
        className="settings-tabs-bar settings-tabs-bar--3"
        role="tablist"
        aria-label="Nhóm cài đặt"
      >
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`settings-tab-pill${active ? " active" : ""}`}
              onClick={() => setTab(item.key)}
            >
              <Icon size={16} strokeWidth={1.8} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 2: Displays & External TV */}
      {tab === "display" && (
        <DisplaySettingsPanel
          displays={displays}
          tvConfig={tvConfig}
          tvActive={tvActive}
          externalTvOpen={externalTvOpen}
          tvFullscreen={tvFullscreen}
          externalDisplayAvailable={externalDisplayAvailable}
          lastDisplaySyncAt={lastDisplaySyncAt}
          currentSong={currentSong}
          isPlaying={isPlaying}
          settings={settings}
          welcomeMediaStatus={welcomeMediaStatus}
          onTvConfigChange={onTvConfigChange}
          onSettingsChange={onSettingsChange}
          onRecheckWelcomeMedia={onRecheckWelcomeMedia}
          onOpenTv={onOpenTv}
          onReopenTv={onReopenTv}
          onCloseTv={onCloseTv}
          onSetTvFullscreen={onSetTvFullscreen}
          onRefreshDisplays={onRefreshDisplays}
          notify={notify}
        />
      )}

      {/* Tab 3: Audio & Playback */}
      {tab === "playback" && (
        <AudioSettingsPanel
          settings={settings}
          onSettingsChange={onSettingsChange}
          notify={notify}
        />
      )}

      {/* Tab 4: Event & System */}
      {tab === "system" && (
        <div className="settings-two-cols">
          {databaseStatus === "recovery-required" && (
            <section className="settings-panel-card settings-panel-card--wide" role="alert">
              <div className="settings-card-head">
                <span className="settings-head-icon"><AlertTriangle size={18} /></span>
                <div className="welcome-media-head-copy">
                  <h2>Cần xác nhận dữ liệu sau sự cố SQLite</h2>
                  <p>
                    Dữ liệu phiên trình duyệt và SQLite có thể khác nhau. Dữ liệu đang dùng chưa bị thay thế;
                    hãy tải sao lưu nếu muốn giữ cả hai bản rồi chọn bản cần tiếp tục.
                  </p>
                </div>
              </div>
              <div className="settings-export-btns">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={recoveryActionBusy}
                  onClick={onKeepBrowserData}
                >
                  <Database size={14} />
                  <span>Giữ bản đang dùng</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={recoveryActionBusy || !recoveryHasSqliteCopy}
                  onClick={onUseSqliteData}
                >
                  <Database size={14} />
                  <span>Dùng bản SQLite</span>
                </button>
              </div>
              {!recoveryHasSqliteCopy && (
                <p className="settings-behavior-note">Chưa có bản SQLite; chỉ có thể giữ dữ liệu đang dùng.</p>
              )}
            </section>
          )}
          <PreEventReadinessCard
            settings={settings}
            tvActive={tvActive}
            externalDisplayAvailable={externalDisplayAvailable}
            welcomeMediaStatus={welcomeMediaStatus}
            onRefreshDisplays={onRefreshDisplays}
            onRecheckWelcomeMedia={onRecheckWelcomeMedia}
            notify={notify}
          />

          <section className="settings-panel-card">
            <div className="settings-card-head">
              <span className="settings-head-icon">
                <Database size={18} strokeWidth={1.85} />
              </span>
              <div className="welcome-media-head-copy">
                <h2>Lịch sử &amp; sao lưu sự kiện</h2>
                <p>Sao lưu toàn bộ dữ liệu tiệc để lưu giữ hoặc khôi phục khi đổi máy.</p>
                <div className="settings-scope-row">
                  <ScopeTag label="Dữ liệu sự kiện" />
                </div>
              </div>
            </div>

            <div className="settings-pref-list">
              <div className="settings-pref-item">
                <div className="settings-pref-copy">
                  <strong>Lịch sử đã hát ({historyCount} bài)</strong>
                  <span>Xem lại danh sách các tiết mục đã biểu diễn trong tiệc.</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onOpenHistory}
                >
                  <History size={14} />
                  <span>Xem lịch sử</span>
                </button>
              </div>

              <div className="settings-pref-item">
                <div className="settings-pref-copy">
                  <strong>Sao lưu &amp; khôi phục dữ liệu tiệc</strong>
                  <span>
                    Xuất thông tin tiệc, cài đặt, hàng chờ và lịch sử; không lưu bài đang phát hay nội dung tệp video chào mừng. Đường dẫn media/thiết bị có thể không dùng được trên máy khác. Khôi phục sẽ thay thế dữ liệu sự kiện hiện tại sau khi xác nhận.
                  </span>
                </div>
                <div className="settings-export-btns">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onExportBackupJson}
                  >
                    <Download size={13} />
                    <span>Tải sao lưu</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => backupInputRef.current?.click()}
                  >
                    <FileUp size={13} />
                    <span>Khôi phục</span>
                  </button>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{ display: "none" }}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) onImportBackupJson(file);
                      event.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="settings-panel-card">
            <div className="settings-card-head">
              <span className="settings-head-icon">
                <Trash2 size={18} strokeWidth={1.85} />
              </span>
              <div className="welcome-media-head-copy">
                <h2>Quản lý dữ liệu buổi tiệc</h2>
                <p>Dọn sạch hàng chờ hiện tại hoặc bắt đầu một buổi tiệc hoàn toàn mới.</p>
                <div className="settings-scope-row">
                  <ScopeTag label="Thao tác cần xác nhận" />
                </div>
              </div>
            </div>

            <div className="settings-pref-list">
              <div className="settings-pref-item settings-reset-block">
                <div className="settings-pref-copy">
                  <strong>Xoá toàn bộ hàng chờ ({queueCount} bài)</strong>
                  <span>Làm trống danh sách bài đang chờ hát; không ảnh hưởng bài đang phát.</span>
                </div>
                {!confirmClearQueue ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-rose"
                    disabled={queueCount === 0}
                    onClick={() => setConfirmClearQueue(true)}
                  >
                    <Trash2 size={14} />
                    <span>Xoá hàng chờ</span>
                  </button>
                ) : (
                  <div className="settings-reset-confirm" role="alert">
                    <span className="settings-reset-warn">
                      <AlertTriangle size={14} />
                      Xoá tất cả {queueCount} bài trong hàng chờ?
                    </span>
                    <div className="settings-export-btns">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setConfirmClearQueue(false)}
                      >
                        Huỷ
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-rose"
                        onClick={() => {
                          setConfirmClearQueue(false);
                          onClearQueue(true);
                        }}
                      >
                        Xác nhận xoá
                      </button>
                    </div>
                  </div>
                )}
              </div>

            </div>
          </section>

          <section className="settings-panel-card">
            <div className="settings-card-head">
              <span className="settings-head-icon">
                <Keyboard size={18} strokeWidth={1.85} />
              </span>
              <div className="welcome-media-head-copy">
                <h2>Phím tắt điều khiển nhanh</h2>
                <p>Dùng bàn phím để thao tác nhanh trong lúc vận hành sân khấu.</p>
                <div className="settings-scope-row">
                  <ScopeTag label="Bảng điều khiển" />
                </div>
              </div>
            </div>

            <div className="hotkey-grid">
              <div className="hotkey-row">
                <span>Phát / Tạm dừng</span>
                <kbd>Space</kbd>
              </div>
              <div className="hotkey-row">
                <span>Qua bài kế tiếp</span>
                <kbd>Ctrl + →</kbd>
              </div>
              <div className="hotkey-row">
                <span>Phát lại từ đầu</span>
                <kbd>Ctrl + R</kbd>
              </div>
              <div className="hotkey-row">
                <span>Tắt / Bật tiếng</span>
                <kbd>M</kbd>
              </div>
              <div className="hotkey-row">
                <span>Tăng / Giảm âm lượng</span>
                <kbd>↑ / ↓</kbd>
              </div>
              <div className="hotkey-row">
                <span>Mở / Tắt màn hình TV</span>
                <kbd>Ctrl + Shift + T</kbd>
              </div>
            </div>
          </section>

          {/* QR Guest Request Panel */}
          <section className="settings-panel-card" id="qr-guest-panel">
            <div className="settings-card-head">
              <span className="settings-head-icon">
                <ListMusic size={18} strokeWidth={1.85} />
              </span>
              <div>
                <h2>QR Yêu cầu bài hát</h2>
                <p>Khách quét QR để gửi yêu cầu bài hát Karaoke</p>
              </div>
            </div>
            <div className="qr-guest-content">
                            <QRGuestRequest
                onNotify={notify}
                onServerChange={onQrServerChange}
              />
            </div>
          </section>

          <section className="settings-panel-card">
            <div className="settings-card-head">
              <span className="settings-head-icon">
                <Database size={18} strokeWidth={1.85} />
              </span>
              <div>
                <h2>Thông tin ứng dụng</h2>
                <p>Phiên bản và chế độ lưu trữ dữ liệu hiện tại.</p>
              </div>
            </div>

            <div className="sys-info-list">
              <div className="sys-info-row">
                <span>Phiên bản</span>
                <strong>ViKara Wedding 1.0.0</strong>
              </div>
              <div className="sys-info-row">
                <span>Chế độ lưu trữ</span>
                <strong>
                  {databaseStatus === "ready"
                    ? "SQLite đã kết nối trên máy tính"
                    : databaseStatus === "checking"
                      ? "Đang kiểm tra kết nối SQLite…"
                      : databaseStatus === "error"
                        ? "SQLite chưa khả dụng — dữ liệu phiên này chỉ lưu trong trình duyệt"
                        : databaseStatus === "recovery-required"
                          ? "SQLite đã kết nối — cần xác nhận bản dữ liệu cần giữ"
                          : "Lưu trên trình duyệt"}
                </strong>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
