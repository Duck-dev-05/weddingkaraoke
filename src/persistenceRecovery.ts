import type { AppSettings, CoupleInfo, HistoryEntry, QueueEntry } from "./types";

export const RECOVERY_MARKER_KEY = "vikara.persistenceRecovery.v1";

export interface PersistedEventSnapshot {
  couple: CoupleInfo;
  settings: AppSettings;
  queue: QueueEntry[];
  history: HistoryEntry[];
}

export type StartupRecoveryDecision =
  | "browser-fallback"
  | "recovery-required"
  | "sqlite-ready"
  | "browser-only";

export function decideStartupRecovery(
  status: "ready" | "unavailable" | "error",
  hasMarker: boolean,
  localDataChangedDuringStartup = false,
): StartupRecoveryDecision {
  if (status === "unavailable") return "browser-only";
  if (status === "error") return "browser-fallback";
  if (hasMarker || localDataChangedDuringStartup) return "recovery-required";
  return "sqlite-ready";
}

export function hasRecoveryMarker(storage: Storage): boolean {
  try {
    const raw = storage.getItem(RECOVERY_MARKER_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return Boolean(
      parsed &&
      typeof parsed === "object" &&
      (parsed as { version?: unknown }).version === 1,
    );
  } catch {
    return false;
  }
}

export function markBrowserFallback(storage: Storage): boolean {
  try {
    if (!hasRecoveryMarker(storage)) {
      storage.setItem(
        RECOVERY_MARKER_KEY,
        JSON.stringify({ version: 1, markedAt: new Date().toISOString() }),
      );
    }
    return hasRecoveryMarker(storage);
  } catch {
    return false;
  }
}

export function clearRecoveryMarker(storage: Storage): boolean {
  try {
    storage.removeItem(RECOVERY_MARKER_KEY);
    return !hasRecoveryMarker(storage);
  } catch {
    return false;
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonicalize(entry)]),
  );
}

export function areSnapshotsEqual(
  first: PersistedEventSnapshot,
  second: PersistedEventSnapshot,
): boolean {
  return JSON.stringify(canonicalize(first)) === JSON.stringify(canonicalize(second));
}

export function readBrowserSnapshot<T extends PersistedEventSnapshot>(
  storage: Storage,
  defaults: T,
): T | null {
  const keys = [
    "vikara.couple.v1",
    "vikara.settings.v1",
    "vikara.queue.v1",
    "vikara.history.v1",
  ] as const;
  if (!keys.some((key) => storage.getItem(key) !== null)) return null;
  try {
    const values = keys.map((key) => storage.getItem(key));
    return {
      ...defaults,
      couple: values[0] === null ? defaults.couple : JSON.parse(values[0]),
      settings: values[1] === null ? defaults.settings : JSON.parse(values[1]),
      queue: values[2] === null ? defaults.queue : JSON.parse(values[2]),
      history: values[3] === null ? defaults.history : JSON.parse(values[3]),
    } as T;
  } catch {
    return null;
  }
}

function snapshotStorageEntries(snapshot: PersistedEventSnapshot) {
  return [
    ["vikara.couple.v1", snapshot.couple],
    ["vikara.settings.v1", snapshot.settings],
    ["vikara.queue.v1", snapshot.queue],
    ["vikara.history.v1", snapshot.history],
  ] as const;
}

/** Writes a complete event snapshot to browser storage, rolling back partial writes on failure. */
export function writeBrowserSnapshotAtomically(
  storage: Storage,
  snapshot: PersistedEventSnapshot,
): boolean {
  const entries = snapshotStorageEntries(snapshot);
  let previous: Array<readonly [string, string | null]> = [];
  try {
    previous = entries.map(([key]) => [key, storage.getItem(key)] as const);
    for (const [key, value] of entries) {
      storage.setItem(key, JSON.stringify(value));
    }
    return true;
  } catch {
    for (const [key, value] of previous) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch {
        // Best-effort rollback; the recovery marker is deliberately retained.
      }
    }
    return false;
  }
}

export type BrowserToSqliteRecoveryResult = "saved" | "save-failed" | "marker-failed";

/** The SQLite snapshot save is transactional; the marker is removed only after it succeeds. */
export async function persistBrowserCopyToSqlite(
  storage: Storage,
  snapshot: PersistedEventSnapshot,
  saveSnapshot: (snapshot: PersistedEventSnapshot) => Promise<boolean>,
  getLatestSnapshot?: () => PersistedEventSnapshot,
): Promise<BrowserToSqliteRecoveryResult> {
  let snapshotToSave = snapshot;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let saved = false;
    try {
      saved = await saveSnapshot(snapshotToSave);
    } catch {
      return "save-failed";
    }
    if (!saved) return "save-failed";

    const latestSnapshot = getLatestSnapshot?.();
    if (!latestSnapshot || areSnapshotsEqual(snapshotToSave, latestSnapshot)) {
      return clearRecoveryMarker(storage) ? "saved" : "marker-failed";
    }
    if (!writeBrowserSnapshotAtomically(storage, latestSnapshot)) return "save-failed";
    snapshotToSave = latestSnapshot;
  }
  return "save-failed";
}

/** Replaces browser state with a previously exported/selected SQLite copy, retaining rollback on failure. */
export function restoreSqliteCopyToBrowser(
  storage: Storage,
  snapshot: PersistedEventSnapshot,
): boolean {
  const entries = snapshotStorageEntries(snapshot);
  let previous: Array<readonly [string, string | null]> = [];
  let previousMarker: string | null = null;
  try {
    previous = entries.map(([key]) => [key, storage.getItem(key)] as const);
    previousMarker = storage.getItem(RECOVERY_MARKER_KEY);
    for (const [key, value] of entries) storage.setItem(key, JSON.stringify(value));
    storage.removeItem(RECOVERY_MARKER_KEY);
    if (hasRecoveryMarker(storage)) throw new Error("Recovery marker could not be cleared.");
    return true;
  } catch {
    for (const [key, value] of previous) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch {
        // Best-effort rollback; the browser copy remains marked for recovery.
      }
    }
    try {
      if (previousMarker === null) storage.removeItem(RECOVERY_MARKER_KEY);
      else storage.setItem(RECOVERY_MARKER_KEY, previousMarker);
    } catch {
      // Best effort; report failure and do not change in-memory state.
    }
    return false;
  }
}
