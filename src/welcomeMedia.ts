import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
  WelcomeMediaConfig,
  WelcomeMediaStatus,
} from "./types";
import { isTauriRuntime } from "./utils";

export const SUPPORTED_VIDEO_ACCEPT =
  ".mp4,.webm,.mov,.m4v,.ogv,video/mp4,video/webm,video/quicktime,video/ogg";

export interface WelcomeMediaInspection {
  path: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  exists: boolean;
  readable: boolean;
  supported: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
};

const IDB_NAME = "vikara-welcome-media-v1";
const IDB_STORE = "media";
export const BROWSER_MEDIA_KEY = "welcome-video";

/** Maximum accepted size for one Welcome Video file: 1 GB. */
export const MAX_WELCOME_VIDEO_BYTES = 1024 * 1024 * 1024;

export type VideoContainer = "mp4" | "webm" | "ogg";

/** Detect the real container from the first bytes of the file, not from its name. */
export function detectVideoContainerFromBytes(
  bytes: Uint8Array,
): VideoContainer | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return "webm"; // EBML header (WebM / Matroska)
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return "ogg"; // "OggS" capture pattern
  }
  if (bytes.length >= 8) {
    const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (
      boxType === "ftyp" ||
      boxType === "moov" ||
      boxType === "mdat" ||
      boxType === "free" ||
      boxType === "wide"
    ) {
      return "mp4"; // ISO Base Media File Format (MP4 / MOV / M4V)
    }
  }
  return null;
}

export function expectedContainerForExtension(
  ext: string,
): VideoContainer | null {
  switch (ext.toLowerCase()) {
    case "mp4":
    case "m4v":
    case "mov":
      return "mp4";
    case "webm":
      return "webm";
    case "ogv":
      return "ogg";
    default:
      return null;
  }
}

async function readBlobHead(blob: Blob, length = 64): Promise<Uint8Array> {
  try {
    const buffer = await blob.slice(0, length).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return new Uint8Array(0);
  }
}

/**
 * Validate that the running Chromium/WebView2 media stack can actually decode
 * the file. The first video frame must decode (loadeddata + frame size > 0).
 * Does not play audio and does not block the UI thread.
 */
export async function verifyVideoDecodes(
  url: string,
  timeoutMs = 20000,
): Promise<{ ok: boolean; reason?: string }> {
  if (typeof document === "undefined") return { ok: true };
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    let settled = false;

    const finish = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("error", onError);
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore cleanup errors.
      }
      resolve({ ok, reason });
    };

    const onLoadedData = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        finish(true);
      } else {
        finish(false, "Tệp không chứa luồng video có thể giải mã.");
      }
    };

    const onError = () => {
      const code = video.error?.code;
      finish(
        false,
        code === 4
          ? "Định dạng video hoặc bộ giải mã (codec) không được hỗ trợ trên trình phát của ứng dụng."
          : "Không thể giải mã tệp video. Tệp có thể bị hỏng hoặc không đầy đủ.",
      );
    };

    const timer = window.setTimeout(() => {
      finish(false, "Hết thời gian chờ khi kiểm tra giải mã video.");
    }, timeoutMs);

    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("error", onError);
    video.src = url;
    try {
      video.load();
    } catch {
      finish(false, "Không thể nạp tệp video để kiểm tra giải mã.");
    }
  });
}

export function getExtensionFromName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return "";
  return fileName.slice(dot + 1).toLowerCase();
}

export function getMimeTypeForExtension(ext: string): string | null {
  return MIME_BY_EXTENSION[ext.toLowerCase()] ?? null;
}

export function isInspectionValid(inspection: WelcomeMediaInspection): boolean {
  return (
    inspection.exists &&
    inspection.readable &&
    inspection.supported &&
    inspection.sizeBytes > 0 &&
    !inspection.errorCode
  );
}

export function parseWelcomeMediaConfig(
  raw: unknown,
): WelcomeMediaConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<WelcomeMediaConfig>;
  if (
    candidate.storage !== "local-path" &&
    candidate.storage !== "indexeddb"
  ) {
    return null;
  }
  if (typeof candidate.source !== "string" || !candidate.source.trim()) {
    return null;
  }
  // Never accept a temporary browser object URL as a persisted reference.
  if (candidate.source.startsWith("blob:")) {
    return null;
  }
  if (typeof candidate.fileName !== "string" || !candidate.fileName.trim()) {
    return null;
  }
  return {
    storage: candidate.storage,
    source: candidate.source,
    fileName: candidate.fileName,
    mimeType:
      typeof candidate.mimeType === "string" && candidate.mimeType
        ? candidate.mimeType
        : getMimeTypeForExtension(getExtensionFromName(candidate.fileName)) ??
          "video/mp4",
    sizeBytes:
      typeof candidate.sizeBytes === "number" &&
      Number.isFinite(candidate.sizeBytes) &&
      candidate.sizeBytes >= 0
        ? candidate.sizeBytes
        : 0,
    updatedAt:
      typeof candidate.updatedAt === "string" && candidate.updatedAt
        ? candidate.updatedAt
        : new Date().toISOString(),
  };
}

export async function inspectBrowserVideoFile(
  file: File,
): Promise<WelcomeMediaInspection> {
  const extension = getExtensionFromName(file.name);
  const expectedContainer = expectedContainerForExtension(extension);
  const mimeType = getMimeTypeForExtension(extension) ?? file.type ?? "";
  const base = {
    path: BROWSER_MEDIA_KEY,
    fileName: file.name,
    extension,
    mimeType,
    sizeBytes: file.size,
    exists: true,
    readable: true,
    supported: Boolean(expectedContainer),
  };

  if (!expectedContainer) {
    return {
      ...base,
      supported: false,
      errorCode: "UNSUPPORTED_FORMAT",
      errorMessage:
        "Định dạng tệp không được hỗ trợ. Vui lòng chọn video MP4, WebM, MOV, M4V hoặc OGV.",
    };
  }

  if (file.size <= 0) {
    return {
      ...base,
      sizeBytes: 0,
      errorCode: "EMPTY_FILE",
      errorMessage: "Tệp video trống hoặc bị hỏng (0 byte).",
    };
  }

  if (file.size > MAX_WELCOME_VIDEO_BYTES) {
    return {
      ...base,
      errorCode: "FILE_TOO_LARGE",
      errorMessage: "Tệp video vượt quá dung lượng tối đa 1 GB. Vui lòng chọn video nhỏ hơn.",
    };
  }

  const head = await readBlobHead(file, 64);
  const container = detectVideoContainerFromBytes(head);
  if (!container) {
    return {
      ...base,
      errorCode: "INVALID_CONTAINER",
      errorMessage:
        "Tệp không chứa dữ liệu video hợp lệ. Tệp có thể bị hỏng hoặc không đúng định dạng.",
    };
  }
  if (container !== expectedContainer) {
    return {
      ...base,
      errorCode: "CONTAINER_MISMATCH",
      errorMessage:
        "Nội dung tệp không khớp với phần mở rộng. Vui lòng chọn đúng tệp video gốc.",
    };
  }

  return {
    ...base,
    errorCode: null,
    errorMessage: null,
  };
}

export async function pickWelcomeVideoNative(): Promise<WelcomeMediaInspection | null> {
  if (!isTauriRuntime()) return null;
  return invoke<WelcomeMediaInspection | null>("pick_welcome_video");
}

export async function inspectWelcomeVideoNative(
  path: string,
): Promise<WelcomeMediaInspection> {
  return invoke<WelcomeMediaInspection>("inspect_welcome_video", { path });
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB không khả dụng trong môi trường này."));
      return;
    }
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Không thể mở bộ nhớ video cục bộ."));
  });
}

export async function saveBrowserWelcomeVideo(
  file: File,
  key = BROWSER_MEDIA_KEY,
): Promise<void> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(file, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Không thể lưu tệp video vào bộ nhớ cục bộ."));
    };
  });
}

export async function loadBrowserWelcomeVideo(
  key = BROWSER_MEDIA_KEY,
): Promise<Blob | null> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => {
      const result = req.result;
      db.close();
      resolve(result instanceof Blob ? result : null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error("Không thể đọc tệp video từ bộ nhớ cục bộ."));
    };
  });
}

export async function clearBrowserWelcomeVideo(
  key = BROWSER_MEDIA_KEY,
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup errors when IndexedDB is unavailable.
  }
}

export async function inspectWelcomeMediaConfig(
  config: WelcomeMediaConfig | null,
): Promise<WelcomeMediaStatus> {
  if (!config) {
    return { valid: false, checking: false };
  }

  if (config.storage === "local-path") {
    if (!isTauriRuntime()) {
      return {
        valid: false,
        checking: false,
        errorCode: "DESKTOP_REQUIRED",
        errorMessage:
          "Video đường dẫn cục bộ chỉ khả dụng khi chạy ứng dụng ViKara Desktop.",
      };
    }

    try {
      const result = await inspectWelcomeVideoNative(config.source);
      if (!isInspectionValid(result)) {
        return {
          valid: false,
          checking: false,
          errorCode: result.errorCode ?? "FILE_INACCESSIBLE",
          errorMessage:
            result.errorMessage ??
            "Tệp video chào mừng không còn khả dụng trên máy tính.",
        };
      }
      // File metadata and container look valid: confirm the runtime decodes it.
      const decoded = await verifyVideoDecodes(convertFileSrc(config.source));
      if (!decoded.ok) {
        return {
          valid: false,
          checking: false,
          errorCode: "DECODE_FAILED",
          errorMessage:
            decoded.reason ??
            "Video chào mừng không thể giải mã trên trình phát của ứng dụng.",
        };
      }
      return { valid: true, checking: false };
    } catch {
      return {
        valid: false,
        checking: false,
        errorCode: "INSPECT_FAILED",
        errorMessage: "Không thể kiểm tra tệp video chào mừng trên máy tính.",
      };
    }
  }

  // Browser IndexedDB fallback
  try {
    const blob = await loadBrowserWelcomeVideo(config.source);
    if (!blob || blob.size <= 0) {
      return {
        valid: false,
        checking: false,
        errorCode: "FILE_NOT_FOUND",
        errorMessage: "Không tìm thấy tệp video đã lưu trong bộ nhớ trình duyệt.",
      };
    }
    if (blob.size > MAX_WELCOME_VIDEO_BYTES) {
      return {
        valid: false,
        checking: false,
        errorCode: "FILE_TOO_LARGE",
        errorMessage:
          "Tệp video vượt quá dung lượng tối đa 1 GB. Vui lòng chọn video nhỏ hơn.",
      };
    }
    const extension = getExtensionFromName(config.fileName);
    const expectedContainer = expectedContainerForExtension(extension);
    const container = detectVideoContainerFromBytes(await readBlobHead(blob, 64));
    if (!expectedContainer || container !== expectedContainer) {
      return {
        valid: false,
        checking: false,
        errorCode: container ? "CONTAINER_MISMATCH" : "INVALID_CONTAINER",
        errorMessage: container
          ? "Nội dung tệp không khớp với phần mở rộng. Vui lòng chọn đúng tệp video gốc."
          : "Tệp không chứa dữ liệu video hợp lệ. Tệp có thể bị hỏng hoặc không đúng định dạng.",
      };
    }
    const url = URL.createObjectURL(blob);
    try {
      const decoded = await verifyVideoDecodes(url);
      if (!decoded.ok) {
        return {
          valid: false,
          checking: false,
          errorCode: "DECODE_FAILED",
          errorMessage:
            decoded.reason ??
            "Video chào mừng không thể giải mã trên trình phát của ứng dụng.",
        };
      }
    } finally {
      URL.revokeObjectURL(url);
    }
    return { valid: true, checking: false };
  } catch {
    return {
      valid: false,
      checking: false,
      errorCode: "FILE_UNREADABLE",
      errorMessage: "Không thể đọc tệp video đã lưu.",
    };
  }
}

export async function resolveWelcomeMediaPlaybackUrl(
  config: WelcomeMediaConfig,
): Promise<{ url: string; revoke: () => void } | null> {
  if (config.storage === "local-path") {
    if (!isTauriRuntime()) return null;
    const url = convertFileSrc(config.source);
    return { url, revoke: () => undefined };
  }

  const blob = await loadBrowserWelcomeVideo(config.source);
  if (!blob || blob.size <= 0) return null;
  const url = URL.createObjectURL(blob);
  return {
    url,
    revoke: () => URL.revokeObjectURL(url),
  };
}

export function toWelcomeMediaPreviewUrl(path: string): string {
  return convertFileSrc(path);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const precision = idx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[idx]}`;
}
