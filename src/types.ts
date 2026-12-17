export type ViewKey = "karaoke" | "settings";

export type Genre =
  | "Nhạc cưới"
  | "Bolero"
  | "Pop"
  | "Ballad"
  | "Song ca"
  | "Dân ca"
  | "Remix"
  | "Nhạc xưa"
  | "Indie"
  | "Quốc tế";

export type KaraokeFilter = Genre;

export type YouTubeValidationStatus =
  | "PENDING_VALIDATION"
  | "VALID_KARAOKE"
  | "UNVERIFIED"
  | "NOT_KARAOKE"
  | "NOT_EMBEDDABLE"
  | "UNAVAILABLE"
  | "REJECTED";

/** Canonical 5-state background validation lifecycle for every YouTube Video ID. */
export type YouTubeValidationState =
  | "PENDING"
  | "VALID_KARAOKE"
  | "INVALID"
  | "UNVERIFIED"
  | "EXPIRED";

export type YouTubeValidationErrorKind =
  | "QUOTA_EXCEEDED"
  | "TIMEOUT"
  | "NETWORK"
  | "API_ERROR"
  | "MISSING_API_KEY";

export type YouTubePlaybackErrorCategory =
  | "EMBEDDING_RESTRICTED"
  | "UNAVAILABLE"
  | "TECHNICAL_FAILURE";

export type YouTubeEligibilityFailureClass =
  | "EMBEDDING_DISABLED"
  | "IFRAME_PLAYBACK_RESTRICTED"
  | "VIDEO_UNAVAILABLE"
  | "TEMPORARY_NETWORK_OR_API_FAILURE"
  | "UNKNOWN_ELIGIBILITY";

export interface Song {
  id: string;
  code: string;
  title: string;
  artist: string;
  duration: number;
  genre: Genre;
  voice: "Nữ" | "Nam" | "Song ca";
  key: string;
  topHit?: boolean;
  youtubeVideoId?: string;
  thumbnailUrl?: string;
  source?: "youtube";
  /** Explicit embeddability, availability & Karaoke content verification state for YouTube sources. */
  youtubeValidationStatus?: YouTubeValidationStatus;
  /** Canonical 5-state background validation lifecycle (`PENDING` | `VALID_KARAOKE` | `INVALID` | `UNVERIFIED` | `EXPIRED`). */
  youtubeValidationState?: YouTubeValidationState;
  /** Explicit failure classification when a YouTube video is ineligible or unverified. */
  youtubeFailureClass?: YouTubeEligibilityFailureClass | null;
  /** True only after the official YouTube IFrame Player API confirmed embedded playback works. */
  youtubeIframeVerified?: boolean;
  /** Internal/operator diagnostic reason when a YouTube video cannot be accepted or requires revalidation. */
  youtubeValidationReason?: string | null;
  /** ISO timestamp of the latest YouTube validation check. */
  youtubeValidatedAt?: string | null;
  /** Marks a previously accepted video as requiring background revalidation before next selection. */
  youtubeNeedsRevalidation?: boolean;
  /** Technical embeddability does not establish copyright clearance; flags source for operator review. */
  youtubeRightsReviewRequired?: boolean;
}

export interface QueueEntry {
  id: string;
  song: Song;
  version: number;
  requestedBy: string;
  note?: string;
}

export type MusicRequestStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "PLAYING"
  | "COMPLETED";

export type MusicRequestValidationStatus =
  | "VALID"
  | "UNRESOLVED"
  | "UNAVAILABLE"
  | "INVALID";

export interface MusicRequest {
  id: string;
  songTitle: string;
  artist: string;
  guestName: string;
  tableNumber: string;
  status: MusicRequestStatus;
  songId?: string | null;
  songCode?: string | null;
  /** `local` is retained only when reading legacy persisted requests; playback only accepts YouTube. */
  sourceProvider?: "youtube" | "local" | null;
  sourceTrackId?: string | null;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
  songDuration?: number;
  songGenre?: Genre | null;
  songVoice?: Song["voice"] | null;
  songKey?: string | null;
  validationStatus: MusicRequestValidationStatus;
  validationError?: string | null;
  clientKey?: string;
  submittedAt: string;
  processedAt?: string | null;
  queueEntryId?: string | null;
  rejectionReason?: string | null;
}

export interface HistoryEntry {
  id: string;
  songId: string;
  title: string;
  artist: string;
  singer: string;
  sungAt: string;
  songKey: string;
}

export interface CoupleInfo {
  groom: string;
  bride: string;
  date: string;
  venue: string;
  hall: string;
  room: string;
  logoUrl?: string;
}

export type WelcomeMediaStorage = "local-path" | "indexeddb";

export interface WelcomeMediaConfig {
  storage: WelcomeMediaStorage;
  /** Absolute local file path in Tauri desktop mode, or IndexedDB key in browser mode. */
  source: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface WelcomeMediaStatus {
  valid: boolean;
  checking: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface AppSettings {
  autoNext: boolean;
  showLyrics: boolean;
  lyricSize: number;
  keepPitch: boolean;
  outputDevice: string;
  inputDevice: string;
  bgVolume: number;
  micVolume: number;
  vocalOffByDefault: boolean;
  crossfade: boolean;
  youtubeKaraokeOnly: boolean;
  welcomeMedia: WelcomeMediaConfig | null;
}

export type ToastKind = "success" | "info" | "music" | "plus";

export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}
