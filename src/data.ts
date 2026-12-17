import type { AppSettings, CoupleInfo } from "./types";

const EMPTY_COUPLE: CoupleInfo = {
  groom: "",
  bride: "",
  date: "",
  venue: "",
  hall: "",
  room: "",
  logoUrl: "",
};

export const DEFAULT_COUPLE: CoupleInfo = {
  ...EMPTY_COUPLE,
  groom: "Gia Khanh",
  bride: "Phương Thảo",
};

export const DEFAULT_SETTINGS: AppSettings = {
  autoNext: true,
  showLyrics: true,
  lyricSize: 100,
  keepPitch: false,
  outputDevice: "default",
  inputDevice: "default",
  bgVolume: 80,
  micVolume: 75,
  vocalOffByDefault: true,
  crossfade: true,
  youtubeKaraokeOnly: true,
  welcomeMedia: null,
};
