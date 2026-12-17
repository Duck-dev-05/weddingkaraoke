import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Film,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import type {
  ToastKind,
  WelcomeMediaConfig,
  WelcomeMediaStatus,
} from "../types";
import { isTauriRuntime } from "../utils";
import {
  BROWSER_MEDIA_KEY,
  SUPPORTED_VIDEO_ACCEPT,
  clearBrowserWelcomeVideo,
  formatFileSize,
  inspectBrowserVideoFile,
  isInspectionValid,
  pickWelcomeVideoNative,
  resolveWelcomeMediaPlaybackUrl,
  saveBrowserWelcomeVideo,
  toWelcomeMediaPreviewUrl,
} from "../welcomeMedia";

interface DraftMedia {
  storage: "local-path" | "indexeddb";
  source: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl: string;
  revokePreviewUrl?: () => void;
  browserFile?: File;
}

interface WelcomeMediaSettingsCardProps {
  welcomeMedia: WelcomeMediaConfig | null;
  welcomeMediaStatus: WelcomeMediaStatus;
  onSaveWelcomeMedia: (config: WelcomeMediaConfig | null) => void;
  onRecheckWelcomeMedia: () => Promise<void>;
  notify: (message: string, kind?: ToastKind) => void;
}

export function WelcomeMediaSettingsCard({
  welcomeMedia,
  welcomeMediaStatus,
  onSaveWelcomeMedia,
  onRecheckWelcomeMedia,
  notify,
}: WelcomeMediaSettingsCardProps) {
  const [draft, setDraft] = useState<DraftMedia | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [previewMeta, setPreviewMeta] = useState<{
    duration: number;
    width: number;
    height: number;
  } | null>(null);
  const [savedPreviewUrl, setSavedPreviewUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<DraftMedia | null>(null);
  draftRef.current = draft;

  // Clean up any draft object URL on unmount
  useEffect(() => {
    return () => {
      draftRef.current?.revokePreviewUrl?.();
    };
  }, []);

  // Resolve playback URL for the currently saved video (for preview in Settings)
  useEffect(() => {
    let cancelled = false;
    let revokeFn: (() => void) | null = null;

    if (!welcomeMedia || !welcomeMediaStatus.valid) {
      setSavedPreviewUrl(null);
      return;
    }

    void resolveWelcomeMediaPlaybackUrl(welcomeMedia)
      .then((resolved) => {
        if (cancelled) {
          resolved?.revoke();
          return;
        }
        if (resolved) {
          revokeFn = resolved.revoke;
          setSavedPreviewUrl(resolved.url);
        } else {
          setSavedPreviewUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) setSavedPreviewUrl(null);
      });

    return () => {
      cancelled = true;
      revokeFn?.();
    };
  }, [welcomeMedia, welcomeMediaStatus.valid]);

  function clearDraft() {
    draftRef.current?.revokePreviewUrl?.();
    setDraft(null);
    setPreviewState("idle");
    setPreviewMeta(null);
    setValidationError(null);
  }

  async function handlePickVideo() {
    setValidationError(null);

    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }

    setPicking(true);
    try {
      const inspection = await pickWelcomeVideoNative();
      if (!inspection) return;

      if (!isInspectionValid(inspection)) {
        setValidationError(
          inspection.errorMessage ??
            "Tệp video đã chọn không hợp lệ hoặc không được hỗ trợ.",
        );
        return;
      }

      draftRef.current?.revokePreviewUrl?.();
      setPreviewMeta(null);
      setPreviewState("loading");
      setDraft({
        storage: "local-path",
        source: inspection.path,
        fileName: inspection.fileName,
        mimeType: inspection.mimeType,
        sizeBytes: inspection.sizeBytes,
        previewUrl: toWelcomeMediaPreviewUrl(inspection.path),
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể mở hộp thoại chọn tệp video.";
      setValidationError(message);
    } finally {
      setPicking(false);
    }
  }

  async function handleBrowserFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setValidationError(null);
    const inspection = await inspectBrowserVideoFile(file);
    if (!isInspectionValid(inspection)) {
      setValidationError(
        inspection.errorMessage ??
          "Tệp video đã chọn không hợp lệ hoặc không được hỗ trợ.",
      );
      return;
    }

    draftRef.current?.revokePreviewUrl?.();
    const previewUrl = URL.createObjectURL(file);
    setPreviewMeta(null);
    setPreviewState("loading");
    setDraft({
      storage: "indexeddb",
      source: BROWSER_MEDIA_KEY,
      fileName: inspection.fileName,
      mimeType: inspection.mimeType,
      sizeBytes: inspection.sizeBytes,
      previewUrl,
      revokePreviewUrl: () => URL.revokeObjectURL(previewUrl),
      browserFile: file,
    });
  }

  async function handleSaveDraft() {
    if (!draft || previewState !== "ready") return;
    setSaving(true);
    setValidationError(null);

    try {
      if (draft.storage === "indexeddb") {
        if (!draft.browserFile) {
          throw new Error("Không tìm thấy dữ liệu tệp video để lưu.");
        }
        await saveBrowserWelcomeVideo(draft.browserFile, draft.source);
      }

      const nextConfig: WelcomeMediaConfig = {
        storage: draft.storage,
        source: draft.source,
        fileName: draft.fileName,
        mimeType: draft.mimeType,
        sizeBytes: draft.sizeBytes,
        updatedAt: new Date().toISOString(),
      };

      onSaveWelcomeMedia(nextConfig);
      draftRef.current?.revokePreviewUrl?.();
      setDraft(null);
      setPreviewState("idle");
      setPreviewMeta(null);
      notify(`Đã lưu video chào mừng “${nextConfig.fileName}”`, "success");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể lưu cấu hình video chào mừng.";
      setValidationError(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveVideo() {
    clearDraft();
    if (welcomeMedia?.storage === "indexeddb") {
      await clearBrowserWelcomeVideo(welcomeMedia.source);
    }
    onSaveWelcomeMedia(null);
    notify("Đã gỡ video chào mừng — TV quay lại màn hình chào mặc định", "info");
  }

  async function handleRecheck() {
    setRechecking(true);
    try {
      await onRecheckWelcomeMedia();
    } finally {
      setRechecking(false);
    }
  }

  const activePreviewUrl = draft ? draft.previewUrl : savedPreviewUrl;
  const activeFileName = draft ? draft.fileName : welcomeMedia?.fileName ?? null;
  const activeSizeBytes = draft ? draft.sizeBytes : welcomeMedia?.sizeBytes ?? 0;
  const activePath =
    draft?.storage === "local-path"
      ? draft.source
      : welcomeMedia?.storage === "local-path"
        ? welcomeMedia.source
        : null;

  const isSavedMissingOrFailed =
    !draft &&
    Boolean(welcomeMedia) &&
    !welcomeMediaStatus.checking &&
    !welcomeMediaStatus.valid;

  const statusTone: "default" | "active" | "draft" | "error" = draft
    ? previewState === "error"
      ? "error"
      : "draft"
    : !welcomeMedia
      ? "default"
      : welcomeMediaStatus.valid
        ? "active"
        : welcomeMediaStatus.checking
          ? "default"
          : "error";

  const statusText = draft
    ? previewState === "error"
      ? "Video không thể phát"
      : previewState === "ready"
        ? "Sẵn sàng lưu · Xem trước thành công"
        : "Đang kiểm tra khả năng phát video…"
    : !welcomeMedia
      ? "Màn hình chào mặc định"
      : welcomeMediaStatus.checking
        ? "Đang kiểm tra tệp video…"
        : welcomeMediaStatus.valid
          ? "Đang hoạt động trên TV (chế độ Chào mừng)"
          : "Tệp không khả dụng · TV đang dùng màn hình mặc định";

  function formatDurationLabel(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  return (
    <section className="settings-panel-card settings-panel-card--wide">
      <div className="settings-card-head">
        <span className="settings-head-icon">
          <Film size={18} strokeWidth={1.85} />
        </span>
        <div className="welcome-media-head-copy">
          <div className="welcome-media-head-row">
            <h2>Video chào mừng trên TV</h2>
            <span className={`welcome-media-badge is-${statusTone}`}>
              {statusTone === "active" && <CheckCircle2 size={13} />}
              {statusTone === "error" && <AlertTriangle size={13} />}
              <span>{statusText}</span>
            </span>
          </div>
          <p>
            Phát video cưới toàn màn hình ở chế độ Chào mừng và tự động dừng khi hát Karaoke hoặc chiếu lời chúc.
          </p>
          <div className="settings-scope-row">
            <span className="settings-scope-tag">Màn hình TV ngoài</span>
            <span className="settings-behavior-note">
              Cần bấm Lưu sau khi chọn video · Áp dụng ngay trên màn hình chờ
            </span>
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept={SUPPORTED_VIDEO_ACCEPT}
        style={{ display: "none" }}
        onChange={(event) => void handleBrowserFileChange(event)}
      />

      {validationError && (
        <div className="welcome-media-alert is-error" role="alert">
          <AlertTriangle size={16} />
          <span>{validationError}</span>
        </div>
      )}

      {isSavedMissingOrFailed && (
        <div className="welcome-media-alert is-error" role="alert">
          <AlertTriangle size={16} />
          <div className="welcome-media-alert-copy">
            <strong>Không thể tải video chào mừng đã lưu</strong>
            <span>
              {welcomeMediaStatus.errorMessage ??
                "Tệp video có thể đã bị xoá, di chuyển hoặc không còn truy cập được. TV đang tự động hiển thị màn hình chào mặc định để không ảnh hưởng buổi tiệc."}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void handleRecheck()}
            disabled={rechecking}
          >
            <RefreshCw size={13} />
            <span>{rechecking ? "Đang kiểm tra…" : "Kiểm tra lại"}</span>
          </button>
        </div>
      )}

      {!draft && !welcomeMedia ? (
        <div className="welcome-media-empty-bar">
          <div className="welcome-media-empty-copy">
            <span className="welcome-media-empty-icon">
              <Film size={20} strokeWidth={1.7} />
            </span>
            <div>
              <strong>Chưa chọn video chào mừng</strong>
              <span>
                TV đang hiển thị màn hình chào mặc định · Hỗ trợ tệp video MP4, WebM, MOV.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handlePickVideo()}
            disabled={picking}
          >
            <FolderOpen size={14} />
            <span>{picking ? "Đang mở hộp thoại…" : "Chọn video từ máy tính"}</span>
          </button>
        </div>
      ) : (
      <div className="welcome-media-grid">
        {/* Left: Real Video Preview or Default Welcome Summary */}
        <div className="welcome-media-preview-col">
          {activePreviewUrl ? (
            <div className="welcome-media-player-wrap">
              <video
                key={activePreviewUrl}
                className="welcome-media-video"
                src={activePreviewUrl}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  if (draft) {
                    setPreviewMeta({
                      duration: video.duration,
                      width: video.videoWidth,
                      height: video.videoHeight,
                    });
                  }
                }}
                onLoadedData={(event) => {
                  // First frame decoded: real decode capability is confirmed.
                  const video = event.currentTarget;
                  if (
                    draft &&
                    video.videoWidth > 0 &&
                    video.videoHeight > 0
                  ) {
                    setPreviewMeta({
                      duration: video.duration,
                      width: video.videoWidth,
                      height: video.videoHeight,
                    });
                    setPreviewState("ready");
                    setValidationError(null);
                  }
                }}
                onCanPlay={(event) => {
                  const video = event.currentTarget;
                  if (
                    draft &&
                    previewState !== "ready" &&
                    video.videoWidth > 0 &&
                    video.videoHeight > 0
                  ) {
                    setPreviewState("ready");
                    setValidationError(null);
                  }
                }}
                onError={() => {
                  if (draft) {
                    setPreviewState("error");
                    setValidationError(
                      "Không thể phát tệp video này. Định dạng mã hoá (codec) có thể không được trình phát hỗ trợ hoặc tệp bị hỏng.",
                    );
                  }
                }}
              />
              {draft && previewMeta && (
                <div className="welcome-media-preview-caption">
                  <span>Xem trước trước khi lưu</span>
                  <span>
                    {previewMeta.width > 0 && previewMeta.height > 0
                      ? `${previewMeta.width}×${previewMeta.height}`
                      : ""}
                    {previewMeta.duration > 0
                      ? ` · ${formatDurationLabel(previewMeta.duration)}`
                      : ""}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="welcome-media-empty-preview">
              <span className="welcome-media-empty-icon">
                <Film size={24} strokeWidth={1.6} />
              </span>
              <strong>
                {welcomeMedia
                  ? "Không có bản xem trước khả dụng"
                  : "Chưa chọn video chào mừng"}
              </strong>
              <span>
                {welcomeMedia
                  ? "Hãy chọn lại tệp video hợp lệ hoặc gỡ để dùng màn hình mặc định."
                  : "TV đang hiển thị màn hình chào mừng mặc định của ViKara Wedding."}
              </span>
            </div>
          )}
        </div>

        {/* Right: File Details & Actions */}
        <div className="welcome-media-info-col">
          <div className="welcome-media-meta-card">
            <div className="welcome-media-meta-row">
              <span>Tệp video</span>
              <strong title={activeFileName ?? undefined}>
                {activeFileName ?? "Mặc định (Không dùng video)"}
              </strong>
            </div>

            {activeSizeBytes > 0 && (
              <div className="welcome-media-meta-row">
                <span>Dung lượng</span>
                <strong>{formatFileSize(activeSizeBytes)}</strong>
              </div>
            )}

            {activePath && (
              <div className="welcome-media-meta-row is-path">
                <span>Vị trí tệp</span>
                <span className="welcome-media-path" title={activePath}>
                  {activePath}
                </span>
              </div>
            )}

            <div className="welcome-media-meta-row">
              <span>Bố cục TV ở chế độ Chào mừng</span>
              <strong>
                {draft
                  ? "Video chào mừng toàn màn hình (sau khi lưu)"
                  : welcomeMedia && welcomeMediaStatus.valid
                    ? "Video chào mừng toàn màn hình"
                    : "Màn hình chào ViKara mặc định"}
              </strong>
            </div>
          </div>

          <div className="welcome-media-actions">
            {draft ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSaveDraft()}
                  disabled={saving || previewState !== "ready"}
                >
                  <Save size={14} />
                  <span>
                    {saving
                      ? "Đang lưu…"
                      : welcomeMedia
                        ? "Lưu & thay thế video"
                        : "Lưu video chào mừng"}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handlePickVideo()}
                  disabled={picking || saving}
                >
                  <FolderOpen size={14} />
                  <span>Chọn tệp khác</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={clearDraft}
                  disabled={saving}
                >
                  <X size={14} />
                  <span>Huỷ chọn</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handlePickVideo()}
                  disabled={picking}
                >
                  <FolderOpen size={14} />
                  <span>
                    {picking
                      ? "Đang mở hộp thoại…"
                      : welcomeMedia
                        ? "Thay video khác"
                        : "Chọn video từ máy tính"}
                  </span>
                </button>
                {welcomeMedia && (
                  <button
                    type="button"
                    className="btn btn-rose"
                    onClick={() => void handleRemoveVideo()}
                  >
                    <Trash2 size={14} />
                    <span>Gỡ video &amp; về mặc định</span>
                  </button>
                )}
              </>
            )}
          </div>

          <div className="welcome-media-hints">
            <span>
              <Check size={13} />
              Hỗ trợ tệp video từ máy tính định dạng MP4, WebM, MOV · Tối đa 1 GB mỗi video · Kiểm tra khả năng giải mã thực tế trước khi lưu.
            </span>
            <span>
              <RotateCcw size={13} />
              Tự động giữ nguyên sau khi khởi động lại ứng dụng.
            </span>
          </div>
        </div>
      </div>
      )}
    </section>
  );
}
