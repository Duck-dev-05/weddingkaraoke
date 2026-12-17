export interface SqlTransactionExecutor {
  execute(query: string, values?: unknown[]): Promise<unknown>;
}

export class SerialOperationQueue {
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  private accepting = true;

  get pendingCount(): number {
    return this.waiting;
  }

  run<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.accepting) {
      return Promise.reject(
        new Error("Database is shutting down; new operations are not accepted."),
      );
    }

    this.waiting += 1;
    const result = this.tail.then(operation, operation);
    this.tail = result.then(
      () => {
        this.waiting -= 1;
      },
      () => {
        this.waiting -= 1;
      },
    );
    return result;
  }

  drain(): Promise<void> {
    return this.tail;
  }

  stopAndDrain(): Promise<void> {
    this.accepting = false;
    return this.tail;
  }
}

export async function withOwnedTransaction<T>(
  db: SqlTransactionExecutor,
  operation: (transaction: { rollback(): Promise<void> }) => Promise<T>,
): Promise<T> {
  await db.execute("BEGIN IMMEDIATE");
  let active = true;
  const rollback = async () => {
    if (!active) return;
    await db.execute("ROLLBACK");
    active = false;
  };

  try {
    const result = await operation({ rollback });
    if (active) {
      await db.execute("COMMIT");
      active = false;
    }
    return result;
  } catch (error) {
    if (active) {
      try {
        await rollback();
      } catch (rollbackError) {
        const failure = new Error(
          "Database operation and its transaction rollback both failed.",
        );
        Object.assign(failure, { operationError: error, rollbackError });
        throw failure;
      }
    }
    throw error;
  }
}

export async function applyMigrationsAtomically(
  db: SqlTransactionExecutor,
  statements: readonly string[],
): Promise<void> {
  await withOwnedTransaction(db, async () => {
    for (const statement of statements) {
      await db.execute(statement);
    }
  });
}

export function validateDbSnapshot(value: unknown): value is {
  couple: Record<string, unknown>;
  settings: Record<string, unknown>;
  queue: unknown[];
  history: unknown[];
} {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Record<string, unknown>;
  const couple = snapshot.couple;
  const settings = snapshot.settings;
  if (
    !couple || typeof couple !== "object" ||
    !settings || typeof settings !== "object" ||
    !Array.isArray(snapshot.queue) ||
    !Array.isArray(snapshot.history)
  ) return false;

  const coupleRecord = couple as Record<string, unknown>;
  if (!["groom", "bride", "date", "venue", "hall", "room"].every(
    (key) => typeof coupleRecord[key] === "string",
  )) return false;
  if (coupleRecord.logoUrl !== undefined && typeof coupleRecord.logoUrl !== "string") return false;

  const settingsRecord = settings as Record<string, unknown>;
  const booleanKeys = [
    "autoNext", "showLyrics", "keepPitch", "vocalOffByDefault",
    "crossfade", "youtubeKaraokeOnly",
  ];
  if (!booleanKeys.every((key) => typeof settingsRecord[key] === "boolean")) return false;
  if (!["outputDevice", "inputDevice"].every((key) => typeof settingsRecord[key] === "string")) return false;
  if (!["lyricSize", "bgVolume", "micVolume"].every(
    (key) => typeof settingsRecord[key] === "number" && Number.isFinite(settingsRecord[key]),
  )) return false;
  if (["bgVolume", "micVolume"].some((key) =>
    (settingsRecord[key] as number) < 0 || (settingsRecord[key] as number) > 100,
  )) return false;

  const welcomeMedia = settingsRecord.welcomeMedia;
  if (welcomeMedia !== null) {
    if (!welcomeMedia || typeof welcomeMedia !== "object") return false;
    const media = welcomeMedia as Record<string, unknown>;
    if (
      (media.storage !== "local-path" && media.storage !== "indexeddb") ||
      !["source", "fileName", "mimeType", "updatedAt"].every(
        (key) => typeof media[key] === "string",
      ) ||
      typeof media.sizeBytes !== "number" || !Number.isFinite(media.sizeBytes) ||
      media.sizeBytes < 0
    ) return false;
  }

  return snapshot.queue.every((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as Record<string, unknown>;
    const song = record.song;
    if (!song || typeof song !== "object") return false;
    const songRecord = song as Record<string, unknown>;
    return typeof record.id === "string" &&
      typeof record.version === "number" && Number.isInteger(record.version) &&
      typeof record.requestedBy === "string" &&
      (record.note === undefined || typeof record.note === "string") &&
      ["id", "code", "title", "artist", "key", "genre", "voice"].every(
        (key) => typeof songRecord[key] === "string",
      ) &&
      typeof songRecord.duration === "number" && Number.isFinite(songRecord.duration);
  }) && snapshot.history.every((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as Record<string, unknown>;
    return ["id", "songId", "title", "artist", "singer", "sungAt", "songKey"].every(
      (key) => typeof record[key] === "string",
    );
  });
}
