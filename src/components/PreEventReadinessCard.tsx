import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  ClipboardCheck,
  Film,
  KeyRound,
  Monitor,
  RefreshCw,
  RotateCcw,
  Save,
  Speaker,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  enumerateAudioDevices,
  resolveSavedDeviceSelection,
} from "../services/audioDeviceService";
import type {
  AppSettings,
  ToastKind,
  WelcomeMediaStatus,
} from "../types";
import {
  getYouTubeApiHealthStatus,
  getYouTubeValidationMetrics,
  resetYouTubeValidationMetrics,
  setRuntimeYouTubeApiKey,
} from "../youtube";

interface PreEventReadinessCardProps {
  settings: AppSettings;
  tvActive: boolean;
  externalDisplayAvailable: boolean;
  welcomeMediaStatus: WelcomeMediaStatus;
  onRefreshDisplays: () => Promise<boolean | null>;
  onRecheckWelcomeMedia: () => Promise<void>;
  notify: (message: string, kind?: ToastKind) => void;
}

type CheckState = "ok" | "warn" | "error" | "unchecked";

interface ReadinessItem {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
  icon: typeof Monitor;
}

export function PreEventReadinessCard({
  settings,
  tvActive,
  externalDisplayAvailable,
  welcomeMediaStatus,
  onRefreshDisplays,
  onRecheckWelcomeMedia,
  notify,
}: PreEventReadinessCardProps) {
  const [checking, setChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [displayScanResult, setDisplayScanResult] = useState<boolean | null>(null);
  const [displayScanCompleted, setDisplayScanCompleted] = useState(false);
  const [audioCheck, setAudioCheck] = useState<{
    state: CheckState;
    detail: string;
  }>({
    state: "unchecked",
    detail: "Chưa kiểm tra loa và micro. Bấm Kiểm tra ngay để xác nhận thiết bị âm thanh.",
  });

  const [apiKeyOpen, setApiKeyOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [apiHealth, setApiHealth] = useState(() => getYouTubeApiHealthStatus());
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [telemetry, setTelemetry] = useState(() => getYouTubeValidationMetrics());

  async function handleRunReadinessCheck() {
    setChecking(true);
    try {
      const [displayFound, audioSnap] = await Promise.all([
        onRefreshDisplays(),
        enumerateAudioDevices(),
        settings.welcomeMedia
          ? onRecheckWelcomeMedia().catch(() => undefined)
          : Promise.resolve(),
      ]);
      setDisplayScanResult(displayFound);
      setDisplayScanCompleted(true);

      const outputRes = resolveSavedDeviceSelection(
        settings.outputDevice,
        audioSnap.outputs,
      );
      if (audioSnap.outputs.length === 0) {
        setAudioCheck({
          state: "error",
          detail: "Không phát hiện loa phát âm thanh nào đang kết nối.",
        });
      } else if (outputRes.state === "unavailable") {
        setAudioCheck({
          state: "warn",
          detail: `Đã phát hiện ${audioSnap.outputs.length} loa, nhưng loa đã lưu đã ngắt kết nối (đang dùng mặc định). Chưa thử phát âm thanh.`,
        });
      } else if (audioSnap.inputs.length === 0) {
        setAudioCheck({
          state: "warn",
          detail: `Đã phát hiện ${audioSnap.outputs.length} loa nhưng chưa phát hiện micro; âm thanh chưa được thử.`,
        });
      } else {
        setAudioCheck({
          state: "warn",
          detail: `Đã phát hiện ${audioSnap.outputs.length} loa · ${audioSnap.inputs.length} micro; chưa xác nhận bằng bài thử âm thanh thực tế.`,
        });
      }

      setApiHealth(getYouTubeApiHealthStatus());
      setTelemetry(getYouTubeValidationMetrics());
      setLastCheckedAt(
        new Date().toLocaleTimeString("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
      notify("Đã hoàn tất kiểm tra mục phát hiện; vẫn cần thử trên loa và TV thực tế", "info");
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Không thể quét thiết bị âm thanh trên máy này.";
      setAudioCheck({ state: "error", detail });
      notify("Không thể hoàn tất kiểm tra thiết bị âm thanh", "info");
    } finally {
      setChecking(false);
    }
  }

  function handleSaveApiKey(event: React.FormEvent) {
    event.preventDefault();
    const clean = apiKeyDraft.trim();
    if (clean.length < 20) {
      notify("Khoá YouTube Data API không hợp lệ (quá ngắn).", "info");
      return;
    }
    setRuntimeYouTubeApiKey(clean);
    setApiHealth(getYouTubeApiHealthStatus());
    setApiKeyDraft("");
    setApiKeyOpen(false);
    notify("Đã lưu khoá YouTube Data API trên máy tính này", "success");
  }

  function handleClearRuntimeApiKey() {
    setRuntimeYouTubeApiKey("");
    setApiHealth(getYouTubeApiHealthStatus());
    setApiKeyDraft("");
    setApiKeyOpen(false);
    notify("Đã gỡ khoá API tuỳ chỉnh và quay lại cấu hình mặc định", "info");
  }

  const online = typeof navigator !== "undefined" ? navigator.onLine : true;
  const apiKeySummary = `${apiHealth.configuredKeyCount} khoá · ${apiHealth.eligibleStandbyKeyCount} dự phòng sẵn sàng · ${apiHealth.quotaExhaustedKeyCount} hết quota · ${apiHealth.invalidKeyCount} không hợp lệ · ${apiHealth.errorKeyCount} lỗi tạm thời`;
  const youtubeReadinessDetail = !online
    ? "Máy tính hiện đang mất kết nối Internet."
    : apiHealth.state === "ready"
      ? `${apiHealth.source === "runtime" ? "Đã cấu hình khoá API tuỳ chỉnh" : "Đã cấu hình khoá YouTube Data API"}; chưa kiểm tra tìm kiếm và phát trực tiếp. ${apiKeySummary}${apiHealth.detail ? ` · ${apiHealth.detail}` : ""}`
      : `${apiHealth.detail ?? "Chưa sẵn sàng tìm kiếm Karaoke."} ${apiKeySummary}`;

  const items: ReadinessItem[] = [
    {
      id: "youtube",
      label: "Mạng & Tìm kiếm Karaoke",
      icon: KeyRound,
      state: !online
        ? "error"
        : apiHealth.state === "ready"
          ? "warn"
          : apiHealth.state === "quota_exceeded"
            ? "warn"
            : "error",
      detail: youtubeReadinessDetail,
    },
    {
      id: "tv",
      label: "Màn hình TV ngoài",
      icon: Monitor,
      state: "warn",
      detail: displayScanCompleted && displayScanResult === true
        ? `Đã phát hiện màn hình ngoài${tvActive ? " và cửa sổ trình chiếu đang mở" : ""}; cần nhìn TV để xác nhận hình ảnh/âm thanh thực tế.`
        : displayScanCompleted && displayScanResult === false
          ? "Không phát hiện màn hình ngoài (cắm HDMI/DisplayPort và chọn Win + P → Mở rộng)."
          : externalDisplayAvailable
            ? "Đã phát hiện màn hình ngoài trước đó; chưa xác nhận hình ảnh/âm thanh thực tế trên TV."
            : "Chưa xác minh màn hình ngoài; cần kiểm tra hình ảnh thực tế trên TV.",
    },
    {
      id: "audio",
      label: "Thiết bị âm thanh",
      icon: Speaker,
      state: audioCheck.state,
      detail: audioCheck.detail,
    },
    {
      id: "welcome",
      label: "Video chào mừng trên TV",
      icon: Film,
      state: !settings.welcomeMedia
        ? "warn"
        : welcomeMediaStatus.valid
          ? "warn"
          : "error",
      detail: !settings.welcomeMedia
        ? "Đang dùng màn hình chào mặc định; chưa xác nhận hiển thị trên TV."
        : welcomeMediaStatus.valid
          ? `Đã xác nhận tệp ${settings.welcomeMedia.fileName} có thể truy cập; chưa thử phát trên TV.`
          : "Tệp video đã lưu không còn truy cập được (TV sẽ tự dùng màn hình mặc định).",
    },
  ];

  const errorCount = items.filter((i) => i.state === "error").length;
  const warnCount = items.filter((i) => i.state === "warn").length;
  const uncheckedCount = items.filter((i) => i.state === "unchecked").length;

  return (
    <section className="settings-panel-card settings-panel-card--wide">
      <div className="settings-card-head">
        <span className="settings-head-icon">
          <ClipboardCheck size={18} strokeWidth={1.85} />
        </span>
        <div className="welcome-media-head-copy">
          <div className="welcome-media-head-row">
            <h2>Kiểm tra nhanh trước giờ tiệc</h2>
            <span
              className={`welcome-media-badge ${
                errorCount > 0
                  ? "is-error"
                  : warnCount > 0
                    ? "is-draft"
                    : "is-active"
              }`}
            >
              {errorCount > 0
                ? `${errorCount} mục cần khắc phục`
                : warnCount > 0
                  ? `${warnCount} mục cần lưu ý`
                  : uncheckedCount > 0
                    ? `${uncheckedCount} mục chưa kiểm tra`
                    : "Tất cả sẵn sàng"}
            </span>
          </div>
          <p>
            Xác nhận mạng, khoá tìm kiếm Karaoke, TV ngoài, âm thanh và video chào mừng trước khi đón khách.
            {lastCheckedAt ? ` · Kiểm tra lúc ${lastCheckedAt}` : ""}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void handleRunReadinessCheck()}
          disabled={checking}
        >
          <RefreshCw size={14} className={checking ? "yt-spin" : undefined} />
          <span>{checking ? "Đang kiểm tra…" : "Kiểm tra ngay"}</span>
        </button>
      </div>

      <div className="readiness-grid">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.id} className={`readiness-row is-${item.state}`}>
              <span className="readiness-icon" aria-hidden="true">
                {item.state === "ok" ? (
                  <CheckCircle2 size={16} />
                ) : item.state === "warn" ? (
                  <AlertTriangle size={16} />
                ) : item.state === "unchecked" ? (
                  <CircleHelp size={16} />
                ) : (
                  <XCircle size={16} />
                )}
              </span>
              <div className="readiness-copy">
                <strong>
                  <Icon size={13} />
                  <span>{item.label}</span>
                </strong>
                <span>{item.detail}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Runtime YouTube API Key Override for Packaged Desktop Builds */}
      <div className="readiness-api-bar">
        <div className="settings-pref-copy">
          <strong>Khoá dịch vụ tìm kiếm YouTube Karaoke</strong>
          <span>
            {apiHealth.source === "runtime"
              ? "Đang sử dụng khoá API lưu riêng trên máy tính này."
              : apiHealth.source === "env"
                ? "Đang sử dụng khoá API cấu hình sẵn trong bản đóng gói."
                : "Chưa cấu hình khoá API — nhập khoá bên phải để kích hoạt tìm kiếm Karaoke."}
          </span>
        </div>

        <div className="settings-export-btns">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setTelemetry(getYouTubeValidationMetrics());
              setTelemetryOpen((open) => !open);
            }}
          >
            <Activity size={13} />
            <span>{telemetryOpen ? "Ẩn chẩn đoán" : "Hiệu năng tìm kiếm"}</span>
          </button>
          {apiHealth.source === "runtime" && (
            <button
              type="button"
              className="btn btn-sm btn-rose"
              onClick={handleClearRuntimeApiKey}
            >
              <Trash2 size={13} />
              <span>Xoá khoá tuỳ chỉnh</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setApiKeyOpen((open) => !open)}
          >
            <KeyRound size={13} />
            <span>{apiKeyOpen ? "Đóng" : "Cập nhật khoá API"}</span>
          </button>
        </div>
      </div>

      {telemetryOpen && (
        <div className="telemetry-panel" aria-label="Chẩn đoán hiệu năng tìm kiếm Karaoke">
          <div className="telemetry-head">
            <strong>Thống kê tìm kiếm &amp; xác minh nền</strong>
            <div className="settings-export-btns">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTelemetry(getYouTubeValidationMetrics())}
              >
                <RefreshCw size={12} />
                <span>Cập nhật</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  resetYouTubeValidationMetrics();
                  setTelemetry(getYouTubeValidationMetrics());
                  notify("Đã đặt lại bộ đếm thống kê tìm kiếm", "info");
                }}
              >
                <RotateCcw size={12} />
                <span>Đặt lại</span>
              </button>
            </div>
          </div>
          <div className="tv-runtime-grid">
            <div className="tv-runtime-cell">
              <span>Thời gian tới bài hợp lệ đầu (P50 / P95)</span>
              <strong>
                {telemetry.searchToFirstValidLatencyMs.count > 0
                  ? `${telemetry.searchToFirstValidLatencyMs.p50Ms} ms / ${telemetry.searchToFirstValidLatencyMs.p95Ms} ms`
                  : "Chưa có dữ liệu"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Độ trễ tìm kiếm API (P50 / P95)</span>
              <strong>
                {telemetry.searchApiLatencyMs.count > 0
                  ? `${telemetry.searchApiLatencyMs.p50Ms} ms / ${telemetry.searchApiLatencyMs.p95Ms} ms`
                  : "Chưa có dữ liệu"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Xác minh IFrame (P50 / P95)</span>
              <strong>
                {telemetry.iframeProbeLatencyMs.count > 0
                  ? `${telemetry.iframeProbeLatencyMs.p50Ms} ms / ${telemetry.iframeProbeLatencyMs.p95Ms} ms`
                  : "Chưa có dữ liệu"}
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Tỉ lệ dùng bộ nhớ đệm (Cache hit)</span>
              <strong>
                {Math.round(telemetry.cacheHitRate * 100)}% ({telemetry.cacheHits} hit / {telemetry.cacheMisses} miss)
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Tổng lượt gọi API / Probe</span>
              <strong>
                {telemetry.apiRequestCount.total} ({telemetry.apiRequestCount.searchApiRequests} search · {telemetry.apiRequestCount.videosApiRequests} videos · {telemetry.apiRequestCount.iframeProbeRequests} probe)
              </strong>
            </div>
            <div className="tv-runtime-cell">
              <span>Tỉ lệ loại video không hợp lệ · Thông lượng</span>
              <strong>
                {Math.round(telemetry.failureRate * 100)}% ({telemetry.failedCount}/{telemetry.validatedTotal}) · {telemetry.validationThroughputPerSec}/s
              </strong>
            </div>
          </div>
        </div>
      )}

      {apiKeyOpen && (
        <form className="readiness-api-form" onSubmit={handleSaveApiKey}>
          <input
            type="password"
            className="field-input"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder="Dán khoá YouTube Data API v3 (AIza…)"
            autoComplete="off"
          />
          <button type="submit" className="btn btn-primary btn-sm">
            <Save size={13} />
            <span>Lưu khoá</span>
          </button>
        </form>
      )}
    </section>
  );
}
