import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileUp,
  History,
  Keyboard,
  KeyRound,
  Laptop,
  Mic,
  MicOff,
  Monitor,
  QrCode,
  RefreshCw,
  Speaker,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { DisplayMode } from "../classifyDisplayTopology";
import type { DisplayInfo, TvDisplayConfig } from "../externalDisplay";
import {
  enumerateAudioDevices,
  getSystemAudioVolume,
  playSpeakerTestTone,
  requestMicrophonePermission,
  resolveSavedDeviceSelection,
  setSystemAudioMute,
  setSystemAudioVolume,
  startMicrophoneTest,
  subscribeAudioDeviceChanges,
  type ActiveMicrophoneTest,
  type AudioDevicesSnapshot,
  type SystemAudioVolumeState,
} from "../services/audioDeviceService";
import type { AppSettings, ToastKind } from "../types";
import {
  getYouTubeApiHealthStatus,
  setRuntimeYouTubeApiKey,
} from "../youtube";
import { QRGuestRequest } from "../components/QRGuestRequest";
import type { DesktopSettingsSection } from "./DesktopTopNav";

interface DesktopSettingsPageProps {
  section: DesktopSettingsSection;
  databaseStatus: "checking" | "ready" | "error" | "browser" | "recovery-required";
  recoveryHasSqliteCopy: boolean;
  recoveryActionBusy: boolean;
  onKeepBrowserData: () => void;
  onUseSqliteData: () => void;
  displayMode: DisplayMode;
  displays: DisplayInfo[];
  lastDisplaySyncAt: string | null;
  tvConfig: TvDisplayConfig;
  settings: AppSettings;
  queueCount: number;
  historyCount: number;
  onTvConfigChange: (patch: Partial<TvDisplayConfig>) => void;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onRefreshDisplays: () => Promise<boolean | null>;
  onClearQueue: (confirmed?: boolean) => void;
  onOpenHistory: () => void;
  onExportBackupJson: () => void;
  onImportBackupJson: (file: File) => void;
  notify: (message: string, kind?: ToastKind) => void;
  onQrServerChange?: (lanIp: string, port: number) => void;
}

function DesktopSwitch({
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

function formatClock(iso: string | null): string {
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

export function DesktopSettingsPage({
  section,
  databaseStatus,
  recoveryHasSqliteCopy,
  recoveryActionBusy,
  onKeepBrowserData,
  onUseSqliteData,
  displayMode,
  displays,
  lastDisplaySyncAt,
  tvConfig,
  settings,
  queueCount,
  historyCount,
  onTvConfigChange,
  onSettingsChange,
  onRefreshDisplays,
  onClearQueue,
  onOpenHistory,
  onExportBackupJson,
  onImportBackupJson,
  notify,
  onQrServerChange,
}: DesktopSettingsPageProps) {
  // --- Audio & Playback State (reusing src/services/audioDeviceService.ts) ---
  const [audioSnapshot, setAudioSnapshot] =
    useState<AudioDevicesSnapshot | null>(null);
  const [refreshingAudio, setRefreshingAudio] = useState(false);
  const [testingSpeaker, setTestingSpeaker] = useState(false);
  const [systemVolume, setSystemVolume] = useState<SystemAudioVolumeState>({
    supported: false,
    volumePercent: 0,
    muted: false,
  });
  const [micTestActive, setMicTestActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const micSessionRef = useRef<ActiveMicrophoneTest | null>(null);

  const stopMicTest = useCallback(() => {
    if (micSessionRef.current) {
      micSessionRef.current.stop();
      micSessionRef.current = null;
    }
    setMicTestActive(false);
    setMicLevel(0);
  }, []);

  const refreshAudio = useCallback(
    async (showToast = false) => {
      setRefreshingAudio(true);
      try {
        const [next, sysVol] = await Promise.all([
          enumerateAudioDevices(),
          getSystemAudioVolume(),
        ]);
        setAudioSnapshot(next);
        setSystemVolume(sysVol);
        if (showToast) {
          notify(
            `Đã cập nhật âm thanh: ${next.outputs.length} loa · ${next.inputs.length} micro`
          );
        }
      } finally {
        setRefreshingAudio(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (section !== "audio") {
      stopMicTest();
      return;
    }
    void refreshAudio(false);
    const unsubscribe = subscribeAudioDeviceChanges(() => {
      void refreshAudio(false);
    });
    return () => {
      unsubscribe();
      stopMicTest();
    };
  }, [section, refreshAudio, stopMicTest]);

  // --- System, Screen Check & App Data State ---
  const [scanningDisplays, setScanningDisplays] = useState(false);
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [apiKeyOpen, setApiKeyOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [apiHealth, setApiHealth] = useState(() => getYouTubeApiHealthStatus());
  const backupInputRef = useRef<HTMLInputElement>(null);

  // --- Handlers: Audio ---
  const outputs = audioSnapshot?.outputs ?? [];
  const inputs = audioSnapshot?.inputs ?? [];
  const permission = audioSnapshot?.permission ?? "prompt";
  const outputResolution = resolveSavedDeviceSelection(
    settings.outputDevice,
    outputs
  );
  const inputResolution = resolveSavedDeviceSelection(
    settings.inputDevice,
    inputs
  );

  async function handleTestSpeaker() {
    setTestingSpeaker(true);
    const targetId =
      outputResolution.state === "connected"
        ? outputResolution.device.deviceId
        : "default";
    const targetLabel =
      outputResolution.device?.label ?? "loa mặc định của hệ thống";
    try {
      const res = await playSpeakerTestTone(targetId);
      if (res.ok) {
        notify(`Đang phát âm thanh thử trên ${targetLabel}`);
      } else if (res.error) {
        notify(res.error, "info");
      }
    } finally {
      window.setTimeout(() => setTestingSpeaker(false), 450);
    }
  }

  async function handleToggleMicTest() {
    if (micTestActive) {
      stopMicTest();
      return;
    }
    setMicError(null);
    if (permission === "prompt" && !audioSnapshot?.labelsAvailable) {
      await requestMicrophonePermission();
      await refreshAudio(false);
    }
    const targetId =
      inputResolution.state === "connected"
        ? inputResolution.device.deviceId
        : "default";

    const res = await startMicrophoneTest({
      deviceId: targetId,
      onLevel: (level) => setMicLevel(level),
      onEnded: (reason) => {
        micSessionRef.current = null;
        setMicTestActive(false);
        setMicLevel(0);
        setMicError(reason);
        void refreshAudio(false);
      },
    });
    if (!res.ok) {
      setMicError(res.error);
      notify(res.error, "info");
      return;
    }
    micSessionRef.current = res.session;
    setMicTestActive(true);
    await refreshAudio(false);
  }

  // --- Handlers: Screen & System ---
  async function handleScanScreens() {
    setScanningDisplays(true);
    try {
      await onRefreshDisplays();
    } finally {
      setScanningDisplays(false);
    }
  }

  function handleSaveApiKey(event: React.FormEvent) {
    event.preventDefault();
    const clean = apiKeyDraft.trim();
    if (clean.length < 20) {
      notify("Khoá YouTube Data API không hợp lệ.", "info");
      return;
    }
    setRuntimeYouTubeApiKey(clean);
    setApiHealth(getYouTubeApiHealthStatus());
    setApiKeyDraft("");
    setApiKeyOpen(false);
    notify("Đã lưu khoá YouTube Data API trên máy tính này");
  }

  const displayTopologyDescription =
    displayMode === "duplicate"
      ? "Windows đang ở chế độ Nhân đôi màn hình (Duplicate) — sân khấu Karaoke phát trực tiếp ngay trên cửa sổ máy tính này."
      : displayMode === "second-screen-only"
        ? "Windows đang ở chế độ Chỉ màn hình thứ hai — sân khấu Karaoke phát trực tiếp trên màn hình đang hoạt động."
        : "Hiện chỉ có màn hình máy tính. Nếu bạn cắm thêm TV/máy chiếu ở chế độ Mở rộng (Win + P → Extend), ViKara sẽ tự chuyển sang chế độ TV ngoài mà không làm gián đoạn bài đang hát.";

  return (
    <div className="dsk-settings-scroll">
      <div className="dsk-settings-container">
        {section === "audio" && (
          <div className="dsk-settings-grid">
            {/* Playback Behavior & Volume */}
            <section className="dsk-set-card">
              <div className="dsk-set-card-head">
                <span className="dsk-set-icon">
                  <Speaker size={17} strokeWidth={1.9} />
                </span>
                <div>
                  <h2>Âm lượng loa &amp; chế độ phát Karaoke</h2>
                  <p>
                    Điều chỉnh âm lượng trong ứng dụng, phát thử trên thiết bị
                    đầu ra đã chọn và cấu hình tự động chuyển bài.
                  </p>
                </div>
              </div>

              <div className="dsk-slider-stack">
                <div className="dsk-slider-block">
                  <div className="dsk-slider-label-row">
                    <strong>Âm lượng nhạc nền trong ViKara</strong>
                    <span>{settings.bgVolume}%</span>
                  </div>
                  <input
                    type="range"
                    className="ext-seek-slider"
                    min={0}
                    max={100}
                    value={settings.bgVolume}
                    onChange={(e) =>
                      onSettingsChange({ bgVolume: Number(e.target.value) })
                    }
                    style={{ "--p": `${settings.bgVolume}%` } as CSSProperties}
                    aria-label="Âm lượng nhạc nền trong ViKara"
                  />
                </div>

                {systemVolume.supported && (
                  <div className="dsk-slider-block">
                    <div className="dsk-slider-label-row">
                      <strong>Âm lượng tổng của Windows</strong>
                      <button
                        type="button"
                        className="dsk-btn is-compact"
                        onClick={() => {
                          const nextMuted = !systemVolume.muted;
                          setSystemVolume((prev) => ({
                            ...prev,
                            muted: nextMuted,
                          }));
                          void setSystemAudioMute(nextMuted).then((res) => {
                            if (res) setSystemVolume(res);
                          });
                        }}
                      >
                        {systemVolume.muted ? (
                          <VolumeX size={13} />
                        ) : (
                          <Volume2 size={13} />
                        )}
                        <span>
                          {systemVolume.muted
                            ? "Tắt tiếng"
                            : `${systemVolume.volumePercent}%`}
                        </span>
                      </button>
                    </div>
                    <input
                      type="range"
                      className="ext-seek-slider"
                      min={0}
                      max={100}
                      value={
                        systemVolume.muted ? 0 : systemVolume.volumePercent
                      }
                      onChange={(e) => {
                        const nextVal = Number(e.target.value);
                        setSystemVolume((prev) => ({
                          ...prev,
                          volumePercent: nextVal,
                          muted: nextVal === 0 ? prev.muted : false,
                        }));
                        void setSystemAudioVolume(nextVal).then((res) => {
                          if (res) setSystemVolume(res);
                        });
                      }}
                      style={
                        {
                          "--p": `${
                            systemVolume.muted ? 0 : systemVolume.volumePercent
                          }%`,
                        } as CSSProperties
                      }
                      aria-label="Âm lượng tổng của Windows"
                    />
                  </div>
                )}
              </div>

              <div className="dsk-device-summary">
                <div className="dsk-device-summary-info">
                  <strong>
                    Thiết bị dùng để phát thử: {" "}
                    {outputResolution.device?.label ??
                      outputs.find((d) => d.isSystemDefault)?.label ??
                      "Mặc định của Windows"}
                  </strong>
                  <span>
                    {outputs.length > 0
                      ? `Phát hiện ${outputs.length} thiết bị đầu ra trên máy tính`
                      : "Đang kiểm tra thiết bị loa…"}
                  </span>
                </div>
                <div className="dsk-card-actions">
                  <button
                    type="button"
                    className="dsk-btn is-primary"
                    disabled={testingSpeaker || outputs.length === 0}
                    onClick={() => void handleTestSpeaker()}
                  >
                    <Volume2 size={14} />
                    <span>{testingSpeaker ? "Đang phát…" : "Phát thử loa"}</span>
                  </button>
                  <button
                    type="button"
                    className="dsk-btn"
                    disabled={refreshingAudio}
                    onClick={() => void refreshAudio(true)}
                  >
                    <RefreshCw
                      size={13}
                      className={refreshingAudio ? "yt-spin" : undefined}
                    />
                    <span>Làm mới</span>
                  </button>
                </div>
              </div>

              <div className="dsk-toggle-list">
                <div className="dsk-toggle-row">
                  <div>
                    <strong>Tự động phát bài kế tiếp trong Hàng chờ</strong>
                    <span>
                      Tự chuyển bài ngay khi bài đang hát trên sân khấu kết thúc.
                    </span>
                  </div>
                  <DesktopSwitch
                    checked={settings.autoNext}
                    onChange={(value) => onSettingsChange({ autoNext: value })}
                    label="Tự động phát bài kế tiếp"
                  />
                </div>

                <div className="dsk-toggle-row">
                  <div>
                    <strong>Ưu tiên tìm phiên bản Karaoke</strong>
                    <span>
                      Tự động thêm từ khoá “karaoke” khi tìm bài hát mới.
                    </span>
                  </div>
                  <DesktopSwitch
                    checked={settings.youtubeKaraokeOnly}
                    onChange={(value) =>
                      onSettingsChange({ youtubeKaraokeOnly: value })
                    }
                    label="Ưu tiên tìm phiên bản Karaoke"
                  />
                </div>
              </div>
            </section>

            {/* Microphone Check */}
            <section className="dsk-set-card">
              <div className="dsk-set-card-head">
                <span className="dsk-set-icon">
                  <Mic size={17} strokeWidth={1.9} />
                </span>
                <div>
                  <h2>Kiểm tra tín hiệu Micro</h2>
                  <p>
                    Đo thử tín hiệu thu âm an toàn trên máy tính (không phát
                    ngược ra loa nên không gây hú).
                  </p>
                </div>
              </div>

              {micError && (
                <div className="dsk-alert is-error" role="alert">
                  <AlertTriangle size={15} />
                  <span>{micError}</span>
                </div>
              )}

              <div className="dsk-mic-list" role="radiogroup" aria-label="Chọn micro kiểm tra">
                {inputs.length === 0 ? (
                  <div className="dsk-empty-box">
                    <MicOff size={20} />
                    <span>Không phát hiện micro nào đang cắm vào máy tính.</span>
                  </div>
                ) : (
                  inputs.map((device) => {
                    const selected =
                      (inputResolution.state === "connected" &&
                        inputResolution.device.deviceId === device.deviceId) ||
                      (inputResolution.state === "default" &&
                        device.isSystemDefault);
                    return (
                      <button
                        key={device.deviceId}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`dsk-mic-row${selected ? " is-selected" : ""}`}
                        onClick={() => {
                          if (micTestActive) stopMicTest();
                          setMicError(null);
                          onSettingsChange({
                            inputDevice: device.isSystemDefault
                              ? "default"
                              : device.deviceId,
                          });
                        }}
                      >
                        <Mic size={14} />
                        <span className="dsk-mic-label">{device.label}</span>
                        {device.isSystemDefault && (
                          <span className="dsk-mic-tag">Mặc định</span>
                        )}
                        {selected && (
                          <CheckCircle2 size={15} className="dsk-mic-check" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="dsk-mic-meter-box">
                <div className="dsk-mic-meter-top">
                  <span>
                    {micTestActive
                      ? "Hãy nói thử vào micro để xem mức tín hiệu…"
                      : "Bấm Kiểm tra micro để xem vạch tín hiệu trực tiếp"}
                  </span>
                  <button
                    type="button"
                    className={`dsk-btn ${
                      micTestActive ? "is-danger" : "is-primary"
                    }`}
                    disabled={inputs.length === 0 || permission === "denied"}
                    onClick={() => void handleToggleMicTest()}
                  >
                    {micTestActive ? <Square size={13} /> : <Mic size={14} />}
                    <span>
                      {micTestActive ? "Dừng kiểm tra" : "Kiểm tra micro"}
                    </span>
                  </button>
                </div>

                <div
                  className="dsk-mic-track"
                  role="meter"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={micLevel}
                  aria-label="Mức tín hiệu micro"
                >
                  <div
                    className="dsk-mic-fill"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        {section === "system" && (
          <div className="dsk-settings-grid">
            {/* Simplified External Screen Detection (No External TV Window Management) */}
            <section className="dsk-set-card">
              <div className="dsk-set-card-head">
                <span className="dsk-set-icon">
                  <Monitor size={17} strokeWidth={1.9} />
                </span>
                <div>
                  <h2>Kiểm tra kết nối màn hình</h2>
                  <p>{displayTopologyDescription}</p>
                </div>
              </div>

              <div className="dsk-screen-box">
                <div className="dsk-screen-box-row">
                  <div className="dsk-screen-box-meta">
                    <Laptop size={16} />
                    <div>
                      <strong>
                        Đang vận hành ở Chế độ máy tính (
                        {Math.max(1, displays.length)} màn hình được ghi nhận)
                      </strong>
                      <span>
                        Quét lần cuối: {formatClock(lastDisplaySyncAt)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="dsk-btn is-primary"
                    disabled={scanningDisplays}
                    onClick={() => void handleScanScreens()}
                  >
                    <RefreshCw
                      size={14}
                      className={scanningDisplays ? "yt-spin" : undefined}
                    />
                    <span>Quét lại màn hình</span>
                  </button>
                </div>

                {displays.length > 0 && (
                  <div className="dsk-detected-screens">
                    {displays.map((d) => (
                      <span key={d.id} className="dsk-screen-chip">
                        {d.label} · {d.width}×{d.height}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="dsk-toggle-list">
                <div className="dsk-toggle-row">
                  <div>
                    <strong>
                      Tự động mở màn hình TV khi cắm màn hình ngoài (Extend)
                    </strong>
                    <span>
                      Giữ nguyên bài hát đang phát, thời gian phát và hàng chờ
                      khi chuyển sang TV ngoài.
                    </span>
                  </div>
                  <DesktopSwitch
                    checked={tvConfig.autoOpen}
                    onChange={(value) => onTvConfigChange({ autoOpen: value })}
                    label="Tự động mở màn hình TV khi cắm màn hình ngoài"
                  />
                </div>
              </div>
            </section>

            {/* QR Guest Song Request (optional supporting feature) */}
            <section className="dsk-set-card">
              <div className="dsk-set-card-head">
                <span className="dsk-set-icon">
                  <QrCode size={17} strokeWidth={1.9} />
                </span>
                <div>
                  <h2>QR Yêu cầu bài hát</h2>
                  <p>Khách quét QR để gửi yêu cầu bài hát Karaoke.</p>
                </div>
              </div>
              <div className="qr-guest-content">
                <QRGuestRequest
                  onNotify={notify}
                  onServerChange={onQrServerChange}
                />
              </div>
            </section>

            {/* Event Data, Backup & Desktop Hotkeys */}
            <section className="dsk-set-card">
              <div className="dsk-set-card-head">
                <span className="dsk-set-icon">
                  <Database size={17} strokeWidth={1.9} />
                </span>
                <div>
                  <h2>Dữ liệu ứng dụng &amp; Phím tắt</h2>
                  <p>
                    Sao lưu danh sách bài hát, quản lý hàng chờ và tra cứu phím
                    tắt thao tác nhanh.
                  </p>
                </div>
              </div>

              {databaseStatus === "recovery-required" && (
                <div className="dsk-warning-box" role="alert">
                  <div className="dsk-warning-copy">
                    <strong><AlertTriangle size={14} /> Cần xác nhận dữ liệu sau sự cố SQLite</strong>
                    <span>
                      Dữ liệu đang dùng chưa bị thay thế. Hãy tải sao lưu nếu muốn giữ cả hai bản rồi chọn bản cần tiếp tục.
                    </span>
                  </div>
                  <div className="dsk-card-actions">
                    <button
                      type="button"
                      className="dsk-btn"
                      disabled={recoveryActionBusy}
                      onClick={onKeepBrowserData}
                    >
                      Giữ bản đang dùng
                    </button>
                    <button
                      type="button"
                      className="dsk-btn"
                      disabled={recoveryActionBusy || !recoveryHasSqliteCopy}
                      onClick={onUseSqliteData}
                    >
                      Dùng bản SQLite
                    </button>
                  </div>
                  {!recoveryHasSqliteCopy && <span>Chưa có bản SQLite; chỉ có thể giữ dữ liệu đang dùng.</span>}
                </div>
              )}

              <div className="dsk-toggle-list">
                <div className="dsk-toggle-row">
                  <div>
                    <strong>Lịch sử đã hát ({historyCount} bài)</strong>
                    <span>Xem lại hoặc phát lại các bài đã biểu diễn.</span>
                  </div>
                  <button
                    type="button"
                    className="dsk-btn"
                    onClick={onOpenHistory}
                  >
                    <History size={14} />
                    <span>Xem lịch sử</span>
                  </button>
                </div>

                <div className="dsk-toggle-row">
                  <div>
                    <strong>Sao lưu &amp; khôi phục (.json)</strong>
                    <span>
                      Lưu trữ cài đặt, hàng chờ và lịch sử.
                    </span>
                  </div>
                  <div className="dsk-card-actions">
                    <button
                      type="button"
                      className="dsk-btn"
                      onClick={onExportBackupJson}
                    >
                      <Download size={13} />
                      <span>Tải sao lưu</span>
                    </button>
                    <button
                      type="button"
                      className="dsk-btn"
                      onClick={() => backupInputRef.current?.click()}
                    >
                      <FileUp size={13} />
                      <span>Khôi phục</span>
                    </button>
                    <input
                      ref={backupInputRef}
                      type="file"
                      accept="application/json,.json"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onImportBackupJson(file);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </div>

                <div className="dsk-toggle-row">
                  <div>
                    <strong>Làm trống hàng chờ ({queueCount} bài)</strong>
                    <span>Không làm gián đoạn bài hát đang phát trên sân khấu.</span>
                  </div>
                  {!confirmClearQueue ? (
                    <button
                      type="button"
                      className="dsk-btn is-danger"
                      disabled={queueCount === 0}
                      onClick={() => setConfirmClearQueue(true)}
                    >
                      <Trash2 size={14} />
                      <span>Xoá hàng chờ</span>
                    </button>
                  ) : (
                    <div className="dsk-card-actions">
                      <button
                        type="button"
                        className="dsk-btn"
                        onClick={() => setConfirmClearQueue(false)}
                      >
                        Huỷ
                      </button>
                      <button
                        type="button"
                        className="dsk-btn is-danger"
                        onClick={() => {
                          setConfirmClearQueue(false);
                          onClearQueue(true);
                        }}
                      >
                        Xác nhận xoá
                      </button>
                    </div>
                  )}
                </div>

                <div className="dsk-toggle-row">
                  <div>
                    <strong>Khoá YouTube Data API</strong>
                    <span>
                      {apiHealth.state === "ready"
                        ? apiHealth.source === "runtime"
                          ? "Đang dùng khoá API tuỳ chỉnh trên máy này"
                          : "Đã cấu hình sẵn sàng tìm kiếm Karaoke"
                        : apiHealth.detail ?? "Chưa cấu hình khoá API"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="dsk-btn"
                    onClick={() => setApiKeyOpen((v) => !v)}
                  >
                    <KeyRound size={13} />
                    <span>{apiKeyOpen ? "Đóng" : "Cấu hình"}</span>
                  </button>
                </div>
              </div>

              {apiKeyOpen && (
                <form className="dsk-apikey-form" onSubmit={handleSaveApiKey}>
                  <input
                    type="password"
                    className="field-input"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder="Dán YouTube Data API v3 Key..."
                    autoComplete="off"
                  />
                  <button type="submit" className="dsk-btn is-primary">
                    Lưu khoá
                  </button>
                  {apiHealth.source === "runtime" && (
                    <button
                      type="button"
                      className="dsk-btn"
                      onClick={() => {
                        setRuntimeYouTubeApiKey("");
                        setApiHealth(getYouTubeApiHealthStatus());
                        setApiKeyOpen(false);
                        notify("Đã khôi phục khoá API mặc định", "info");
                      }}
                    >
                      Mặc định
                    </button>
                  )}
                </form>
              )}

              <div className="dsk-hotkeys-box">
                <div className="dsk-hotkeys-title">
                  <Keyboard size={14} />
                  <span>Phím tắt Chế độ máy tính</span>
                </div>
                <div className="dsk-hotkeys-grid">
                  <div>
                    <span>Tìm bài hát nhanh</span>
                    <kbd>Ctrl + K</kbd>
                  </div>
                  <div>
                    <span>Mở rộng sân khấu</span>
                    <kbd>Alt + T</kbd>
                  </div>
                  <div>
                    <span>Phát / Tạm dừng</span>
                    <kbd>Space</kbd>
                  </div>
                  <div>
                    <span>Qua bài kế tiếp</span>
                    <kbd>Ctrl + →</kbd>
                  </div>
                  <div>
                    <span>Phát lại từ đầu</span>
                    <kbd>Ctrl + R</kbd>
                  </div>
                  <div>
                    <span>Âm lượng / Tắt tiếng</span>
                    <kbd>↑ / ↓ · M</kbd>
                  </div>
                </div>
              </div>

              <div className="dsk-storage-foot">
                <span>ViKara Wedding 1.0.0</span>
                <span>·</span>
                <span>
                  {databaseStatus === "ready"
                    ? "Lưu trữ cục bộ SQLite đã kết nối"
                    : databaseStatus === "browser"
                      ? "Lưu trữ trình duyệt (localStorage)"
                      : databaseStatus === "recovery-required"
                        ? "SQLite đã kết nối — cần xác nhận bản dữ liệu cần giữ"
                        : databaseStatus === "error"
                          ? "SQLite chưa khả dụng — dữ liệu phiên này ở trình duyệt"
                          : "Đang kiểm tra bộ nhớ"}
                </span>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
