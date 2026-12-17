import type { CoupleInfo } from "./types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function formatTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(
    seconds % 60,
  ).padStart(2, "0")}`;
}

export function normalize(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

const CHROMATIC = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

export function transposeKey(key: string, semitones: number): string {
  const match = /^([A-G])(#|b)?(m?)$/.exec(key);
  if (!match) return key;
  const [, letter, accidental, minor] = match;
  const flatMap: Record<string, string> = {
    Db: "C#",
    Eb: "D#",
    Gb: "F#",
    Ab: "G#",
    Bb: "A#",
  };
  let root = letter + (accidental ?? "");
  if (flatMap[root]) root = flatMap[root];
  const index = CHROMATIC.indexOf(root);
  if (index === -1) return key;
  const next = (index + semitones + CHROMATIC.length * 4) % CHROMATIC.length;
  return `${CHROMATIC[next]}${minor}`;
}

export function nowClock(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes(),
  ).padStart(2, "0")}`;
}

export function stripLegacyDemoCoupleNames(couple: CoupleInfo): CoupleInfo {
  const groom = couple.groom.trim() || "Gia Khanh";
  const bride = couple.bride.trim() || "Phương Thảo";
  return { ...couple, groom, bride };
}

export interface CoupleDisplayNames {
  groom: string;
  bride: string;
  groomConfigured: boolean;
  brideConfigured: boolean;
  isConfigured: boolean;
}

export function getCoupleDisplayNames(couple: CoupleInfo): CoupleDisplayNames {
  const groomTrim = couple.groom.trim();
  const brideTrim = couple.bride.trim();
  return {
    groom: groomTrim || "Gia Khanh",
    bride: brideTrim || "Phương Thảo",
    groomConfigured: true,
    brideConfigured: true,
    isConfigured: true,
  };
}


