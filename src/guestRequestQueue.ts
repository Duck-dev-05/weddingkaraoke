import type { QueueEntry, Song } from "./types";

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Event payload emitted by the Rust guest server on `vikara-guest-request`.
 * The Rust struct serializes field names in snake_case; camelCase aliases are
 * accepted so older or browser-originated payloads keep working.
 */
export interface GuestRequestEventPayload {
  id?: unknown;
  guest?: unknown;
  table?: unknown;
  songTitle?: unknown;
  song_title?: unknown;
  artist?: unknown;
  youtubeVideoId?: unknown;
  youtube_video_id?: unknown;
  thumbnailUrl?: unknown;
  thumbnail_url?: unknown;
  durationSeconds?: unknown;
  duration_seconds?: unknown;
}

export interface ParsedGuestRequest {
  title: string;
  artist: string;
  guest: string;
  videoId: string;
  thumbnailUrl: string;
  durationSeconds: number;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function firstPositiveSeconds(...values: unknown[]): number {
  for (const value of values) {
    const numeric = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return Math.round(numeric);
  }
  return 0;
}

/**
 * Normalizes a raw guest-request event payload. Returns null when the request
 * has no title or no valid 11-character YouTube video ID, because local
 * non-YouTube sources are not playable in the karaoke workflow.
 */
export function parseGuestRequestPayload(raw: unknown): ParsedGuestRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as GuestRequestEventPayload;
  const title = firstString(payload.songTitle, payload.song_title).trim();
  if (!title) return null;
  const videoId = firstString(payload.youtubeVideoId, payload.youtube_video_id).trim();
  if (!YOUTUBE_VIDEO_ID_RE.test(videoId)) return null;

  const artist = firstString(payload.artist).trim() || "Khách";
  const guest = firstString(payload.guest).trim() || "Khách";
  const thumbnailUrl =
    firstString(payload.thumbnailUrl, payload.thumbnail_url).trim() ||
    `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
  const durationSeconds =
    firstPositiveSeconds(payload.durationSeconds, payload.duration_seconds) || 240;

  return { title, artist, guest, videoId, thumbnailUrl, durationSeconds };
}

/**
 * Builds a QueueEntry for the existing queue. The entry uses the same Song
 * identity and validation fields as YouTube search results so duplicate checks
 * and eligibility checks behave identically for both entry paths.
 */
export function buildGuestQueueEntry(
  parsed: ParsedGuestRequest,
  existingQueue: readonly QueueEntry[],
): QueueEntry {
  const version =
    existingQueue.reduce(
      (max, entry) =>
        Number.isFinite(entry.version) ? Math.max(max, entry.version) : max,
      0,
    ) + 1;
  const song: Song = {
    id: `yt-${parsed.videoId}`,
    code: `YT-${parsed.videoId.slice(0, 6).toUpperCase()}`,
    title: parsed.title,
    artist: parsed.artist,
    duration: parsed.durationSeconds,
    genre: "Pop",
    voice: "Song ca",
    key: "C",
    topHit: false,
    youtubeVideoId: parsed.videoId,
    thumbnailUrl: parsed.thumbnailUrl,
    source: "youtube",
    youtubeValidationStatus: "VALID_KARAOKE",
    youtubeValidationState: "VALID_KARAOKE",
    youtubeFailureClass: null,
    youtubeIframeVerified: true,
    youtubeValidationReason: null,
    youtubeValidatedAt: new Date().toISOString(),
    youtubeNeedsRevalidation: false,
    youtubeRightsReviewRequired: true,
  };

  return {
    id: `guest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    song,
    version,
    requestedBy: parsed.guest,
    note: "Yêu cầu qua QR",
  };
}
