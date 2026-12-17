import type {
  AppSettings,
  CoupleInfo,
  HistoryEntry,
  QueueEntry,
} from "../types";

export interface WeddingBackupPayload {
  version: 1;
  exportedAt: string;
  couple: CoupleInfo;
  settings: AppSettings;
  queue: QueueEntry[];
  history: HistoryEntry[];
}

function safeFileSlug(couple: CoupleInfo): string {
  const base = [couple.groom, couple.bride, couple.date]
    .filter(Boolean)
    .join("-")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return base || new Date().toISOString().slice(0, 10);
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Export the wedding event data as a JSON backup. */
export function exportWeddingKeepsakeJson(
  data: Omit<WeddingBackupPayload, "version" | "exportedAt">,
): void {
  const payload: WeddingBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
  };
  const filename = `vikara-sao-luu-su-kien-${safeFileSlug(data.couple)}.json`;
  triggerDownload(
    filename,
    JSON.stringify(payload, null, 2),
    "application/json;charset=utf-8",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasStringFields(
  value: Record<string, unknown>,
  fields: string[],
): boolean {
  return fields.every((field) => typeof value[field] === "string");
}

function isValidSong(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const genres = [
    "Nhạc cưới",
    "Bolero",
    "Pop",
    "Ballad",
    "Song ca",
    "Dân ca",
    "Remix",
    "Nhạc xưa",
    "Indie",
    "Quốc tế",
  ];
  return (
    hasStringFields(value, ["id", "code", "title", "artist", "key", "voice"]) &&
    typeof value.duration === "number" &&
    Number.isFinite(value.duration) &&
    value.duration >= 0 &&
    genres.includes(String(value.genre))
  );
}

function isValidQueueEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasStringFields(value, ["id", "requestedBy"]) &&
    typeof value.version === "number" &&
    Number.isFinite(value.version) &&
    isValidSong(value.song) &&
    (value.note === undefined || typeof value.note === "string")
  );
}

function isValidHistoryEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasStringFields(value, [
      "id",
      "songId",
      "title",
      "artist",
      "singer",
      "sungAt",
      "songKey",
    ])
  );
}

/** Parse a JSON backup; legacy Wishes fields are ignored without affecting stored data. */
export function parseWeddingBackupJson(raw: string): WeddingBackupPayload | null {
  if (raw.length > 10 * 1024 * 1024) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;

    const couple = parsed.couple;
    const settings = parsed.settings;
    const queue = parsed.queue;
    const history = parsed.history;
    if (
      (parsed.version !== undefined && parsed.version !== 1) ||
      !isRecord(couple) ||
      !hasStringFields(couple, ["groom", "bride"]) ||
      !["date", "venue", "hall", "room", "logoUrl"].every(
        (field) => couple[field] === undefined || typeof couple[field] === "string",
      ) ||
      !isRecord(settings) ||
      ![
        "autoNext",
        "showLyrics",
        "keepPitch",
        "vocalOffByDefault",
        "crossfade",
        "youtubeKaraokeOnly",
      ].every((field) => settings[field] === undefined || typeof settings[field] === "boolean") ||
      !["lyricSize", "bgVolume", "micVolume"].every(
        (field) =>
          settings[field] === undefined ||
          (typeof settings[field] === "number" && Number.isFinite(settings[field])),
      ) ||
      !["outputDevice", "inputDevice"].every(
        (field) => settings[field] === undefined || typeof settings[field] === "string",
      ) ||
      (settings.welcomeMedia !== undefined &&
        settings.welcomeMedia !== null &&
        !isRecord(settings.welcomeMedia)) ||
      (queue !== undefined &&
        (!Array.isArray(queue) || !queue.every(isValidQueueEntry))) ||
      (history !== undefined &&
        (!Array.isArray(history) || !history.every(isValidHistoryEntry)))
    ) {
      return null;
    }

    return {
      version: 1,
      exportedAt:
        typeof parsed.exportedAt === "string"
          ? parsed.exportedAt
          : new Date().toISOString(),
      couple: couple as unknown as CoupleInfo,
      settings: settings as unknown as AppSettings,
      queue: (Array.isArray(queue) ? queue : []) as unknown as QueueEntry[],
      history: (Array.isArray(history) ? history : []) as unknown as HistoryEntry[],
    };
  } catch {
    return null;
  }
}
