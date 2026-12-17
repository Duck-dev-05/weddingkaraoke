import { describe, expect, it, vi } from "vitest";
const { loadDatabaseMock, invokeMock } = vi.hoisted(() => ({
  loadDatabaseMock: vi.fn(),
  invokeMock: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load: loadDatabaseMock } }));
import {
  approveMusicRequestInDb,
  initializeDatabase,
  insertMusicRequestToDb,
  listMusicRequestsFromDb,
  registerDatabaseShutdownFlush,
  saveSnapshot,
  shutdownDatabase,
  saveWeddingIdentity,
} from "../db";
import { DEFAULT_COUPLE } from "../data";
import {
  applyMigrationsAtomically,
  SerialOperationQueue,
  validateDbSnapshot,
  withOwnedTransaction,
} from "../databaseReliability";
import {
  decideQueueAdvance,
  shouldAcceptTvPresentation,
  shouldHandlePlaybackError,
  shouldRecordPlaybackHistory,
} from "../playbackSession";
import { mergePersistedSettingsWithPendingChanges } from "../settingsHydration";
import { DEFAULT_SETTINGS } from "../data";
import { isCurrentWelcomeMediaCheck } from "../welcomeMediaCheck";

describe("A3 lifecycle reliability guards", () => {
  it("ignores a completed Welcome check after its request or config is superseded", () => {
    expect(isCurrentWelcomeMediaCheck(2, 3, "indexeddb:old:1", "indexeddb:new:2")).toBe(false);
    expect(isCurrentWelcomeMediaCheck(3, 3, "indexeddb:old:1", "indexeddb:new:2")).toBe(false);
    expect(isCurrentWelcomeMediaCheck(3, 3, "indexeddb:new:2", "indexeddb:new:2")).toBe(true);
  });

  it("accepts only current-session TV errors when a session ID is provided", () => {
    expect(shouldHandlePlaybackError(8, 8)).toBe(true);
    expect(shouldHandlePlaybackError(7, 8)).toBe(false);
    expect(shouldHandlePlaybackError(undefined, 8)).toBe(true);
  });

  it("preserves the current song for manual Next when no eligible queue entry exists", () => {
    const ineligible = { eligible: false, title: "Unavailable" };
    expect(decideQueueAdvance([ineligible], (entry) => entry.eligible, true)).toEqual({
      type: "preserve-current",
    });
    expect(decideQueueAdvance([], () => true, true)).toEqual({ type: "preserve-current" });
  });

  it("finishes naturally with no eligible next song and skips ineligible queue entries", () => {
    const ineligible = { eligible: false, title: "Unavailable" };
    const eligible = { eligible: true, title: "Available" };
    expect(decideQueueAdvance([ineligible], (entry) => entry.eligible, false)).toEqual({
      type: "finish-current",
    });
    expect(decideQueueAdvance([ineligible, eligible], (entry) => entry.eligible, false)).toEqual({
      type: "play",
      index: 1,
      entry: eligible,
    });
  });

  it("records playback once per session and rejects stale TV presentations", () => {
    expect(shouldRecordPlaybackHistory(4, null, true)).toBe(true);
    expect(shouldRecordPlaybackHistory(4, 4, true)).toBe(false);
    expect(shouldRecordPlaybackHistory(0, null, true)).toBe(false);
    expect(shouldRecordPlaybackHistory(4, null, false)).toBe(false);
    expect(shouldAcceptTvPresentation(5, 6)).toBe(false);
    expect(shouldAcceptTvPresentation(6, 6)).toBe(true);
    expect(shouldAcceptTvPresentation(7, 6)).toBe(true);
  });

  it("keeps settings changed during database initialization over the loaded snapshot", () => {
    const persisted = { ...DEFAULT_SETTINGS, autoNext: false, bgVolume: 24 };
    const merged = mergePersistedSettingsWithPendingChanges(persisted, {
      autoNext: true,
      micVolume: 42,
    });

    expect(merged.autoNext).toBe(true);
    expect(merged.bgVolume).toBe(24);
    expect(merged.micVolume).toBe(42);
    expect(merged.showLyrics).toBe(DEFAULT_SETTINGS.showLyrics);
  });

  it("serializes complete database operations and drains them before rejecting new work", async () => {
    const queue = new SerialOperationQueue();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const first = queue.run(async () => {
      order.push("first:start");
      await firstGate;
      order.push("first:end");
    });
    const second = queue.run(async () => { order.push("second"); });
    const drained = queue.stopAndDrain();

    expect(queue.pendingCount).toBe(2);
    await expect(queue.run(async () => undefined)).rejects.toThrow("shutting down");
    releaseFirst();
    await Promise.all([first, second, drained]);
    expect(order).toEqual(["first:start", "first:end", "second"]);
    expect(queue.pendingCount).toBe(0);
  });

  it("commits owned transactions and rolls back failed migrations", async () => {
    const calls: string[] = [];
    const db = {
      execute: vi.fn(async (query: string) => {
        calls.push(query);
        if (query === "BROKEN MIGRATION") throw new Error("migration failed");
      }),
    };

    await withOwnedTransaction(db, async () => { calls.push("WORK"); });
    expect(calls.slice(0, 3)).toEqual(["BEGIN IMMEDIATE", "WORK", "COMMIT"]);

    calls.length = 0;
    await expect(
      applyMigrationsAtomically(db, ["CREATE TABLE a", "BROKEN MIGRATION"]),
    ).rejects.toThrow("migration failed");
    expect(calls).toEqual([
      "BEGIN IMMEDIATE",
      "CREATE TABLE a",
      "BROKEN MIGRATION",
      "ROLLBACK",
    ]);
  });

  it("preserves both operation and rollback failures for diagnosis", async () => {
    const operationError = new Error("write failed");
    const rollbackError = new Error("rollback failed");
    const db = {
      execute: vi.fn(async (query: string) => {
        if (query === "ROLLBACK") throw rollbackError;
      }),
    };

    try {
      await withOwnedTransaction(db, async () => { throw operationError; });
      throw new Error("expected transaction to reject");
    } catch (error) {
      expect(error).toMatchObject({ operationError, rollbackError });
    }
  });

  it("rejects malformed snapshots before they can replace persisted data", () => {
    const valid = {
      couple: { ...DEFAULT_COUPLE },
      settings: { ...DEFAULT_SETTINGS },
      queue: [],
      history: [],
    };
    expect(validateDbSnapshot(valid)).toBe(true);
    expect(validateDbSnapshot({ ...valid, queue: [{ id: "bad", song: {} }] })).toBe(false);
    expect(validateDbSnapshot({ ...valid, settings: { ...DEFAULT_SETTINGS, bgVolume: 101 } })).toBe(false);
  });

  it("does not report successful SQLite writes when the desktop database is unavailable", async () => {
    const snapshot = {
      couple: { ...DEFAULT_COUPLE },
      settings: { ...DEFAULT_SETTINGS },
      queue: [],
      history: [],
    };
    const initialized = await initializeDatabase();
    expect(initialized.status).toBe("unavailable");
    await expect(saveWeddingIdentity(DEFAULT_COUPLE)).resolves.toBe(false);
    await expect(saveSnapshot(snapshot)).resolves.toBe(false);
    await expect(approveMusicRequestInDb({
      requestId: "request",
      song: {
        id: "song", code: "S", title: "Song", artist: "Artist", duration: 100,
        genre: "Pop", voice: "Nam", key: "C",
      },
      queueEntryId: "queue",
      requestedBy: "Guest",
      processedAt: new Date(0).toISOString(),
    })).resolves.toMatchObject({ ok: false, code: "DB_ERROR" });
    await expect(insertMusicRequestToDb({
      id: "request",
      songTitle: "A song",
      artist: "Artist",
      guestName: "Guest",
      tableNumber: "1",
      status: "PENDING",
      validationStatus: "UNRESOLVED",
      submittedAt: new Date(0).toISOString(),
    })).resolves.toMatchObject({ ok: false });
  });

  it("initializes an existing schema safely, reports read/write failures, and flushes before close", async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const executed: string[] = [];
    let failReads = false;
    let failSnapshotWrite = false;
    const database = {
      execute: vi.fn(async (query: string) => {
        executed.push(query);
        if (query.startsWith("ALTER TABLE settings ADD COLUMN input_device")) {
          throw new Error("duplicate column name: input_device");
        }
        if (failSnapshotWrite && query === "DELETE FROM queue_entries") {
          throw new Error("simulated write failure");
        }
      }),
      select: vi.fn(async () => {
        if (failReads) throw new Error("simulated read failure");
        return [];
      }),
      close: vi.fn(async () => true),
    };
    loadDatabaseMock.mockResolvedValue(database);
    invokeMock.mockResolvedValue("CREATE TABLE IF NOT EXISTS couple (id INTEGER PRIMARY KEY);");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { __TAURI_INTERNALS__: {} },
    });

    try {
      const initialized = await initializeDatabase();
      expect(initialized).toEqual({ status: "ready", snapshot: null });
      expect(executed).toContain("CREATE TABLE IF NOT EXISTS couple (id INTEGER PRIMARY KEY)");
      expect(executed).toContain("ALTER TABLE settings ADD COLUMN input_device TEXT NOT NULL DEFAULT 'default'");
      expect(executed.some((query) => query.startsWith("DELETE FROM"))).toBe(false);

      failReads = true;
      await expect(initializeDatabase()).resolves.toEqual({ status: "error" });
      await expect(listMusicRequestsFromDb()).resolves.toBeNull();
      failReads = false;

      failSnapshotWrite = true;
      const snapshot = {
        couple: { ...DEFAULT_COUPLE },
        settings: { ...DEFAULT_SETTINGS },
        queue: [],
        history: [],
      };
      await expect(saveSnapshot(snapshot)).resolves.toBe(false);
      expect(executed).toContain("ROLLBACK");
      failSnapshotWrite = false;

      const unregister = registerDatabaseShutdownFlush(async () => {
        expect(await saveSnapshot(snapshot)).toBe(true);
      });
      await expect(shutdownDatabase()).resolves.toBeUndefined();
      unregister();
      expect(database.close).toHaveBeenCalledOnce();
      expect(executed[executed.length - 1]).toBe("COMMIT");
    } finally {
      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    }
  });
});
