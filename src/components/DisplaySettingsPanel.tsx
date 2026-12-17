import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Laptop,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  RotateCw,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import type { DisplayInfo, TvDisplayConfig } from "../externalDisplay";
import type {
  AppSettings,
  Song,
  ToastKind,
  WelcomeMediaStatus,
} from "../types";
import { isTauriRuntime } from "../utils";
import { WelcomeMediaSettingsCard } from "./WelcomeMediaSettingsCard";

interface DisplaySettingsPanelProps {
  displays: DisplayInfo[];
  tvConfig: TvDisplayConfig;
  tvActive: boolean;
  externalTvOpen: boolean;
  tvFullscreen: boolean;
  externalDisplayAvailable: boolean;
  lastDisplaySyncAt: string | null;
  currentSong: Song | null;
  isPlaying: boolean;
  settings: AppSettings;
  welcomeMediaStatus: WelcomeMediaStatus;
  onTvConfigChange: (patch: Partial<TvDisplayConfig>) => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onRecheckWelcomeMedia: () => Promise<void>;
  onOpenTv: () => void;
  onReopenTv: () => void;
  onCloseTv: () => void;
  onSetTvFullscreen: (fullscreen: boolean) => void;
  onRefreshDisplays: () => void;
  notify: (message: string, kind?: ToastKind) => void;
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className={`switch${checked ? " on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function formatSyncClock(iso: string | null): string {
  if (!iso) return "Chưa quét";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function DisplaySettingsPanel({
  displays,
  tvConfig,
  tvActive,
  externalTvOpen,
  tvFullscreen,
  externalDisplayAvailable,
  lastDisplaySyncAt,
  currentSong,
  isPlaying,
  settings,
  welcomeMediaStatus,
  onTvConfigChange,
  onSettingsChange,
  onRecheckWelcomeMedia,
  onOpenTv,
  onReopenTv,
  onCloseTv,
  onSetTvFullscreen,
  onRefreshDisplays,
  notify,
}: DisplaySettingsPanelProps) {
  const [confirmCloseTv, setConfirmCloseTv] = useState(false);

  const externalDisplays = displays.filter((d) => !d.isAppScreen);
  const assignedTvDisplay = displays.find((d) => d.isAssignedTv) ?? null;
  const savedMonitorUnavailable =
    Boolean(tvConfig.mainMonitorId) &&
    !externalDisplays.some((d) => d.id === tvConfig.mainMonitorId);
  const mainUnassigned = !tvConfig.mainMonitorId;

  const desktopMode = isTauriRuntime();

  const presentationModeLabel = currentSong
    ? isPlaying
      ? `Đang phát Karaoke · ${currentSong.title}`
      : `Tạm dừng Karaoke · ${currentSong.title}`
    : settings.welcomeMedia && welcomeMediaStatus.valid
      ? "Video chào mừng toàn màn hình"
      : "Màn hình chào mặc định";

  function handleRequestCloseTv() {
    if (currentSong && isPlaying) {
      setConfirmCloseTv(true);
      return;
    }
    onCloseTv();
  }

  return (
    <div className="audio-settings-layout">
      {/* E. Connection Status & Live Refresh Strip */}
      <section className="audio-status-strip" aria-label="Trạng thái kết nối màn hình">
        <div className="audio-status-summary">
          <span
            className={`audio-status-dot${
              externalDisplayAvailable ? "" : " is-warn"
            }`}
            aria-hidden="true"
          />
          <div className="audio-status-copy">
            <strong>
              {desktopMode
                ? externalDisplayAvailable
                  ? `Đã phát hiện ${displays.length} màn hình · TV ngoài sẵn sàng (${assignedTvDisplay?.label ?? "Màn hình phụ"})`
                  : `Đang kết nối ${Math.max(1, displays.length)} màn hình · Chưa phát hiện màn hình TV ngoài`
                : "Đang chạy ở chế độ trình duyệt (chỉ dùng màn hình xem trước)"}
            </strong>
            <span>
              Cập nhật lần cuối lúc {formatSyncClock(lastDisplaySyncAt)} · Tự động nhận biết khi cắm/rút cáp HDMI, DisplayPort, USB-C hoặc đổi độ phân giải.
            </span>
          </div>
        </div>

        <div className="audio-status-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={onRefreshDisplays}
          >
            <RefreshCw size={14} />
            <span>Làm mới màn hình</span>
          </button>
        </div>
      </section>

      <div className="settings-two-cols">
        {/* A & B. Detected Displays & External TV Assignment */}
        <section className="settings-panel-card">
          <div className="settings-card-head">
            <span className="settings-head-icon">
              <Monitor size={18} strokeWidth={1.85} />
            </span>
            <div className="welcome-media-head-copy">
              <div className="welcome-media-head-row">
                <h2>Thiết bị hiển thị &amp; vai trò Main LED</h2>
                <span
                  className={`welcome-media-badge ${
                    externalDisplayAvailable ? "is-active" : "is-draft"
                  }`}
                >
                  <span>
                    {externalDisplays.length > 0
                      ? `${externalDisplays.length} màn hình ngoài`
                      : "Chưa có màn hình ngoài"}
                  </span>
                </span>
              </div>
              <p>
                Chọn rõ màn hình Main LED. ViKara không tự chuyển nội dung sang màn hình khác khi mục tiêu đã mất hoặc chưa được gán.
              </p>
              <div className="settings-scope-row">
                <span className="settings-scope-tag">Màn hình TV ngoài</span>
                <span className="settings-behavior-note">
                  Tự động lưu · Chuyển TV ngay không dừng nhạc
                </span>
              </div>
            </div>
          </div>

          {(savedMonitorUnavailable || mainUnassigned) && (
            <div className="welcome-media-alert is-error" role="alert">
              <AlertTriangle size={16} />
              <div className="welcome-media-alert-copy">
                <strong>
                  {mainUnassigned
                    ? "Chưa gán màn hình Main LED"
                    : "Màn hình Main LED đã gán hiện không khả dụng"}
                </strong>
                <span>
                  {mainUnassigned
                    ? "Chọn thủ công một màn hình ngoài bên dưới. Không có màn hình nào được tự chọn."
                    : "Nội dung không được chuyển sang màn hình khác. Kết nối lại màn hình đã chọn hoặc chủ động gán mục tiêu mới."}
                </span>
              </div>
            </div>
          )}

          {/* Display Device List */}
          <div className="audio-device-list" role="radiogroup" aria-label="Danh sách màn hình">
            {displays.length === 0 ? (
              <div className="audio-device-empty">
                <Monitor size={16} />
                <span>
                  {desktopMode
                    ? "Chưa đọc được danh sách màn hình. Bấm Làm mới màn hình để thử lại."
                    : `Màn hình trình duyệt hiện tại (${window.screen.width}×${window.screen.height}). Hãy dùng ứng dụng ViKara Desktop để quản lý nhiều màn hình.`}
                </span>
              </div>
            ) : (
              displays.map((display) => {
                const isConsole = display.isAppScreen;
                const isAssigned = display.isAssignedTv;
                const scalePct = Math.round((display.scaleFactor || 1) * 100);
                return (
                  <button
                    key={display.id}
                    type="button"
                    role="radio"
                    aria-checked={isAssigned}
                    disabled={isConsole}
                    className={`audio-device-row${isAssigned ? " is-selected" : ""}`}
                    onClick={() => {
                      if (isConsole) return;
                      onTvConfigChange({ mainMonitorId: display.id });
                      notify(`Đã gán ${display.label} làm Main LED`);
                    }}
                  >
                    <span className="audio-device-icon" aria-hidden="true">
                      {display.isInternal || isConsole ? (
                        <Laptop size={15} />
                      ) : (
                        <Tv size={15} />
                      )}
                    </span>
                    <div className="audio-device-info">
                      <strong>
                        {display.label}
                        {display.friendlyName ? (
                          <span className="display-num-suffix">
                            {" "}
                            · Màn hình {display.displayNumber}
                          </span>
                        ) : null}
                      </strong>
                      <div className="audio-device-tags">
                        <span className="audio-tag is-live">
                          <CheckCircle2 size={11} />
                          Đang kết nối
                        </span>
                        {display.connectionType && (
                          <span className="audio-tag">
                            {display.connectionType}
                          </span>
                        )}
                        <span className="audio-tag">
                          {display.width}×{display.height}
                          {display.refreshRateHz ? ` · ${display.refreshRateHz} Hz` : ""}
                          {scalePct !== 100 ? ` · ${scalePct}%` : ""}
                        </span>
                        {display.isPrimary && (
                          <span className="audio-tag is-default">
                            Màn hình chính
                          </span>
                        )}
                        {isConsole && (
                          <span className="audio-tag">Bảng điều khiển</span>
                        )}
                        {isAssigned && (
                          <span className="audio-tag is-selected">
                            Main LED
                          </span>
                        )}
                        {!isConsole && !isAssigned && (
                          <span className="audio-tag">Chưa gán · Bấm để chọn Main LED</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {tvConfig.mainMonitorId && (
            <div className="audio-card-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onTvConfigChange({ mainMonitorId: "" })}
              >
                Gỡ gán Main LED
              </button>
            </div>
          )}

          {!externalDisplayAvailable && (
            <div className="cast-howto">
              <span className="cast-howto-label">
                Chưa thấy màn hình TV? Khắc phục nhanh
              </span>
              <div className="cast-howto-step">
                <span className="cast-howto-num">1</span>
                <span>Cắm cáp HDMI, DisplayPort hoặc USB-C từ máy tính sang TV / máy chiếu.</span>
              </div>
              <div className="cast-howto-step">
                <span className="cast-howto-num">2</span>
                <span>Nhấn tổ hợp <strong>Win + P</strong> và chọn <strong>Mở rộng màn hình (Extend)</strong>.</span>
              </div>
              <div className="cast-howto-step">
                <span className="cast-howto-num">3</span>
                <span>Bấm <strong>Làm mới màn hình</strong> ở phía trên nếu TV chưa tự xuất hiện.</span>
              </div>
            </div>
          )}

          <div className="settings-info-note">
            <Info size={15} />
            <span>
              Độ phân giải và tần số quét được đọc trực tiếp từ Windows. Để thay đổi độ phân giải màn hình, hãy chỉnh trong Cài đặt hiển thị của Windows.
            </span>
          </div>
        </section>

        {/* C. TV Presentation Window Management */}
        <section className="settings-panel-card">
          <div className="settings-card-head">
            <span className="settings-head-icon">
              <Tv size={18} strokeWidth={1.85} />
            </span>
            <div className="welcome-media-head-copy">
              <h2>Cửa sổ trình chiếu TV</h2>
              <p>Quản lý trạng thái mở, đóng, mở lại và chế độ toàn màn hình của cửa sổ TV.</p>
              <div className="settings-scope-row">
                <span className="settings-scope-tag">Màn hình TV ngoài</span>
                <span className="settings-behavior-note">
                  Giữ nguyên bài hát, thời gian phát và hàng chờ
                </span>
              </div>
            </div>
          </div>

          {/* 4 Distinct Runtime States */}
          <div className="tv-runtime-grid" aria-label="Trạng thái chi tiết cửa sổ TV">
            <div className="tv-runtime-cell">
              <span>Màn hình ngoài</span>
              <strong className={externalDisplayAvailable ? "is-ok" : ""}>
                {externalDisplayAvailable ? "Đã kết nối" : "Chưa kết nối"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Cửa sổ TV</span>
              <strong className={tvActive ? "is-ok" : ""}>
                {externalTvOpen
                  ? "Đang mở (TV ngoài)"
                  : tvActive
                    ? "Đang mở (Xem trước)"
                    : "Đang đóng"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Toàn màn hình</span>
              <strong className={tvActive && tvFullscreen ? "is-ok" : ""}>
                {!tvActive
                  ? "Chưa mở"
                  : tvFullscreen
                    ? "Đang bật"
                    : "Chế độ cửa sổ"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Nội dung trình chiếu</span>
              <strong title={presentationModeLabel}>{presentationModeLabel}</strong>
            </div>
          </div>

          <div className="settings-pref-list tv-screen-config">
            <div className="settings-pref-item">
              <div className="settings-pref-copy">
                <strong>Tự động mở TV khi kết nối màn hình ngoài</strong>
                <span>
                  Tự khôi phục cửa sổ TV và đúng vị trí bài hát khi cắm lại cáp hoặc bật lại TV.
                </span>
              </div>
              <Toggle
                checked={tvConfig.autoOpen}
                onChange={(value) => onTvConfigChange({ autoOpen: value })}
                label="Tự động mở TV khi kết nối màn hình ngoài"
              />
            </div>
          </div>

          {confirmCloseTv && (
            <div className="settings-reset-confirm" role="alert">
              <span className="settings-reset-warn">
                <AlertTriangle size={14} />
                Karaoke đang phát trên TV. Đóng cửa sổ TV? (Nhạc vẫn giữ nguyên tại vị trí hiện tại)
              </span>
              <div className="settings-export-btns">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setConfirmCloseTv(false)}
                >
                  Huỷ
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-rose"
                  onClick={() => {
                    setConfirmCloseTv(false);
                    onCloseTv();
                  }}
                >
                  Xác nhận đóng TV
                </button>
              </div>
            </div>
          )}

          {/* Dedicated Window Controls */}
          <div className="tv-window-controls">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenTv}
            >
              <Monitor size={15} />
              <span>{tvActive ? "Đưa lại lên màn hình TV" : "Mở màn hình TV"}</span>
            </button>

            {tvActive && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={onReopenTv}
                  title="Đóng và mở lại cửa sổ TV trên đúng màn hình đã gán"
                >
                  <RotateCw size={15} />
                  <span>Mở lại TV</span>
                </button>

                <button
                  type="button"
                  className="btn"
                  onClick={() => onSetTvFullscreen(!tvFullscreen)}
                >
                  {tvFullscreen ? (
                    <>
                      <Minimize2 size={15} />
                      <span>Thoát toàn màn hình</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 size={15} />
                      <span>Bật toàn màn hình</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className="btn btn-rose"
                  onClick={handleRequestCloseTv}
                >
                  <X size={15} />
                  <span>Đóng TV</span>
                </button>
              </>
            )}
          </div>

          <div className="settings-info-note">
            <Info size={15} />
            <span>
              Màn hình TV chỉ là đầu ra trình chiếu đồng bộ từ Bảng điều khiển — không tạo luồng âm thanh thứ hai. Khi rút cáp hoặc bật lại TV, bài hát đang phát, thời gian phát và hàng chờ đều được giữ nguyên.
            </span>
          </div>
        </section>

        {/* D. Wedding Presentation Settings */}
        <section className="settings-panel-card settings-panel-card--wide">
          <div className="settings-card-head">
            <span className="settings-head-icon">
              <Sparkles size={18} strokeWidth={1.85} />
            </span>
            <div className="welcome-media-head-copy">
              <h2>Nội dung trình chiếu trên TV</h2>
              <p>Trạng thái Karaoke hiện tại và video chào mừng trên sân khấu.</p>
              <div className="settings-scope-row">
                <span className="settings-scope-tag">Màn hình TV ngoài</span>
                <span className="settings-behavior-note">
                  Tự động lưu · Áp dụng ngay
                </span>
              </div>
            </div>
          </div>

        </section>

        {/* Welcome Video Background Settings (Reused existing component) */}
        <WelcomeMediaSettingsCard
          welcomeMedia={settings.welcomeMedia}
          welcomeMediaStatus={welcomeMediaStatus}
          onSaveWelcomeMedia={(welcomeMedia) =>
            onSettingsChange({ welcomeMedia })
          }
          onRecheckWelcomeMedia={onRecheckWelcomeMedia}
          notify={notify}
        />
      </div>
    </div>
  );
}
