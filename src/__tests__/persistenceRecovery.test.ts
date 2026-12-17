import { describe, expect, it } from "vitest";
import { DEFAULT_COUPLE, DEFAULT_SETTINGS } from "../data";
import {
  areSnapshotsEqual,
  clearRecoveryMarker,
  decideStartupRecovery,
  hasRecoveryMarker,
  markBrowserFallback,
  persistBrowserCopyToSqlite,
  readBrowserSnapshot,
  restoreSqliteCopyToBrowser,
  writeBrowserSnapshotAtomically,
  type PersistedEventSnapshot,
} from "../persistenceRecovery";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  failKey: string | null = null;

  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) {
    if (key === this.failKey) throw new Error("Storage write failed");
    this.values.set(key, String(value));
  }
}

function makeSnapshot(): PersistedEventSnapshot {
  return {
    couple: { ...DEFAULT_COUPLE, groom: "Browser groom" },
    settings: { ...DEFAULT_SETTINGS },
    queue: [],
    history: [],
  };
}

describe("SQLite fallback recovery", () => {
  it("requires an explicit choice when a fallback marker or startup edit exists", () => {
    expect(decideStartupRecovery("error", false)).toBe("browser-fallback");
    expect(decideStartupRecovery("unavailable", true)).toBe("browser-only");
    expect(decideStartupRecovery("ready", false)).toBe("sqlite-ready");
    expect(decideStartupRecovery("ready", true)).toBe("recovery-required");
    expect(decideStartupRecovery("ready", false, true)).toBe("recovery-required");
  });

  it("marks browser fallback and clears the marker only after recovery", () => {
    const storage = new MemoryStorage();
    expect(markBrowserFallback(storage)).toBe(true);
    expect(hasRecoveryMarker(storage)).toBe(true);
    expect(clearRecoveryMarker(storage)).toBe(true);
    expect(hasRecoveryMarker(storage)).toBe(false);
  });

  it("preserves the recovery marker when SQLite saving fails", async () => {
    const storage = new MemoryStorage();
    markBrowserFallback(storage);
    const result = await persistBrowserCopyToSqlite(storage, makeSnapshot(), async () => false);
    expect(result).toBe("save-failed");
    expect(hasRecoveryMarker(storage)).toBe(true);
  });

  it("persists the browser copy before clearing the marker", async () => {
    const storage = new MemoryStorage();
    markBrowserFallback(storage);
    const snapshot = makeSnapshot();
    let saved: PersistedEventSnapshot | null = null;
    const result = await persistBrowserCopyToSqlite(storage, snapshot, async (next) => {
      saved = next;
      return true;
    });

    expect(result).toBe("saved");
    expect(saved).toEqual(snapshot);
    expect(hasRecoveryMarker(storage)).toBe(false);
  });

  it("retries with edits made while the SQLite recovery save is pending", async () => {
    const storage = new MemoryStorage();
    markBrowserFallback(storage);
    const original = makeSnapshot();
    const latest = { ...original, couple: { ...original.couple, groom: "Latest groom" } };
    const savedSnapshots: PersistedEventSnapshot[] = [];
    let readLatest = false;

    const result = await persistBrowserCopyToSqlite(
      storage,
      original,
      async (snapshot) => {
        savedSnapshots.push(snapshot);
        return true;
      },
      () => {
        readLatest = true;
        return latest;
      },
    );

    expect(result).toBe("saved");
    expect(savedSnapshots).toEqual([original, latest]);
    expect(readLatest).toBe(true);
    expect(hasRecoveryMarker(storage)).toBe(false);
  });

  it("atomically writes and restores browser snapshots", () => {
    const storage = new MemoryStorage();
    const first = makeSnapshot();
    expect(writeBrowserSnapshotAtomically(storage, first)).toBe(true);
    expect(readBrowserSnapshot(storage, first)).toEqual(first);

    const second = { ...first, couple: { ...first.couple, groom: "SQLite groom" } };
    markBrowserFallback(storage);
    expect(restoreSqliteCopyToBrowser(storage, second)).toBe(true);
    expect(readBrowserSnapshot(storage, first)).toEqual(second);
    expect(hasRecoveryMarker(storage)).toBe(false);
    expect(areSnapshotsEqual(first, first)).toBe(true);
    expect(areSnapshotsEqual(first, second)).toBe(false);
  });

  it("rolls back partial browser snapshot writes and keeps the recovery marker", () => {
    const storage = new MemoryStorage();
    const original = makeSnapshot();
    expect(writeBrowserSnapshotAtomically(storage, original)).toBe(true);
    markBrowserFallback(storage);
    const changed = { ...original, couple: { ...original.couple, groom: "Changed" } };
    storage.failKey = "vikara.queue.v1";

    expect(writeBrowserSnapshotAtomically(storage, changed)).toBe(false);
    expect(readBrowserSnapshot(storage, original)).toEqual(original);
    expect(hasRecoveryMarker(storage)).toBe(true);
  });
});
