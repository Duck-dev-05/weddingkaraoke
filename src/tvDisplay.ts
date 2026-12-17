import type {
  CoupleInfo,
  QueueEntry,
  Song,
  WelcomeMediaConfig,
} from "./types";
import { isTauriRuntime } from "./utils";

export { isTauriRuntime };

export const TV_STATE_EVENT = "vikara-tv-state";
export const TV_READY_EVENT = "vikara-tv-ready";
export const TV_CLOSE_EVENT = "vikara-tv-close";
export const TV_PROGRESS_EVENT = "vikara-tv-progress";
export const TV_ENDED_EVENT = "vikara-tv-ended";
export const TV_ERROR_EVENT = "vikara-tv-error";
export const TV_WELCOME_MEDIA_ERROR_EVENT = "vikara-tv-welcome-media-error";
export const DISPLAY_CHANGE_EVENT = "vikara-display-changed";

export interface TvSeekRequest {
  time: number;
  seq: number;
}

export interface TvProgressPayload {
  playbackSessionId: number;
  time: number;
  duration: number;
}

export interface TvEndedPayload {
  playbackSessionId: number;
}

export interface TvWelcomeMediaErrorPayload {
  source: string;
  reason: string;
}

export interface TvErrorPayload {
  playbackSessionId: number;
  message: string;
  code?: number;
  videoId?: string;
}

export interface TvQueueNotification {
  id: number;
  title: string;
  requestedBy: string;
  position: number;
}

export interface TvDisplayState {
  song: Song | null;
  playbackSessionId: number;
  time: number;
  isPlaying: boolean;
  volume: number;
  muted: boolean;
  seekRequest: TvSeekRequest | null;
  queue: QueueEntry[];
  couple: CoupleInfo;
  pitch: number;
  welcomeMedia: WelcomeMediaConfig | null;
  welcomeMediaAvailable: boolean;
  darkTheme: boolean;
  queueNotification: TvQueueNotification | null;
  qrLanIp?: string;
  qrPort?: number;
}

