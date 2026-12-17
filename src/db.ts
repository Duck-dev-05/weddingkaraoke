import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_COUPLE, DEFAULT_SETTINGS } from "./data";
import type {
  AppSettings,
  CoupleInfo,
  Genre,
  HistoryEntry,
  MusicRequest,
  MusicRequestStatus,
  MusicRequestValidationStatus,
  QueueEntry,
  Song,
  WelcomeMediaConfig,
  YouTubeEligibilityFailureClass,
  YouTubeValidationStatus,
} from "./types";
import { isTauriRuntime } from "./utils";
import {
  applyMigrationsAtomically,
  SerialOperationQueue,
  validateDbSnapshot,
  withOwnedTransaction,
} from "./databaseReliability";
import { parseWelcomeMediaConfig } from "./welcomeMedia";
import {
  getCachedYouTubeValidation,
  seedConfirmedRestrictionInCache,
} from "./youtube";

interface PersistedSongValidationMeta {
  status: YouTubeValidationStatus;
  failureClass?: YouTubeEligibilityFailureClass | null;
  iframeVerified?: boolean;
  reason?: string | null;
  validatedAt?: string | null;
  needsRevalidation?: boolean;
}

function parseSongValidationMetaMap(
  raw?: string,
): Record<string, PersistedSongValidationMeta> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, PersistedSongValidationMeta>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export interface DbSnapshot {
  couple: CoupleInfo;
  settings: AppSettings;
  queue: QueueEntry[];
  history: HistoryEntry[];
}

export type DatabaseInitialization =
  | { status: "ready"; snapshot: DbSnapshot | null }
  | { status: "unavailable" }
  | { status: "error" };

interface SqlDatabase {
  execute(query: string, values?: unknown[]): Promise<unknown>;
  select<T>(query: string, values?: unknown[]): Promise<T>;
  close?(db?: string): Promise<boolean>;
}

function splitSqlStatements(sql: string): string[] {
  const withoutComments = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  return withoutComments
    .split(";")
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

async function ensureSchemaInitialized(db: SqlDatabase): Promise<void> {
  const initSql = await invoke<string>("get_db_init_sql");
  await applyMigrationsAtomically(db, splitSqlStatements(initSql));
}

async function addColumnIfMissing(
  db: SqlDatabase,
  table: "settings" | "queue_entries",
  column: "input_device" | "note",
  definition: string,
): Promise<void> {
  try {
    await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const duplicateColumn = message.toLowerCase().includes("duplicate column name");
    if (!duplicateColumn || !message.toLowerCase().includes(column)) throw error;
  }
}

async function ensureActiveSchemaCompatibility(db: SqlDatabase): Promise<void> {
  await withOwnedTransaction(db, async () => {
    await addColumnIfMissing(
      db,
      "settings",
      "input_device",
      "TEXT NOT NULL DEFAULT 'default'",
    );
    await addColumnIfMissing(
      db,
      "queue_entries",
      "note",
      "TEXT NOT NULL DEFAULT ''",
    );
  });
}

let dbPromise: Promise<SqlDatabase | null> | null = null;
let databaseQuarantined = false;
const databaseOperations = new SerialOperationQueue();

async function recoverAfterRollbackFailure(
  db: SqlDatabase,
  rollbackError: unknown,
): Promise<void> {
  databaseQuarantined = true;
  console.error("[db] SQLite connection quarantined after rollback failure:", rollbackError);
  try {
    const closed = await db.close?.();
    if (closed === false) {
      console.error("[db] SQLite plugin did not close the quarantined connection pool.");
    }
  } catch (closeError) {
    console.error("[db] Could not close the quarantined SQLite connection:", closeError);
  }
}

async function rollbackAfterFailure(db: SqlDatabase, operationError: unknown): Promise<void> {
  try {
    await db.execute("ROLLBACK");
  } catch (rollbackError) {
    console.error("[db] SQLite operation and rollback both failed:", operationError);
    await recoverAfterRollbackFailure(db, rollbackError);
  }
}

async function getDb(): Promise<SqlDatabase | null> {
  if (!isTauriRuntime() || databaseQuarantined) return null;

  if (!dbPromise) {
    dbPromise = (async () => {
      let openedDb: SqlDatabase | null = null;
      try {
        const { default: Database } = await import("@tauri-apps/plugin-sql");
        openedDb = (await Database.load("sqlite:vikara.db")) as unknown as SqlDatabase;
        await ensureSchemaInitialized(openedDb);
        await ensureActiveSchemaCompatibility(openedDb);
        return openedDb;
      } catch (error) {
        console.error(
          "[db] Không khởi tạo được SQLite; dữ liệu cần SQLite chưa khả dụng:",
          error,
        );
        if (openedDb?.close) {
          await openedDb.close().catch((closeError) => {
            console.error("[db] Could not close SQLite after initialization failed:", closeError);
          });
        }
        dbPromise = null;
        return null;
      }
    })();
  }

  return dbPromise;
}

export function isDatabaseAvailable(): boolean {
  return isTauriRuntime() && !databaseQuarantined;
}

interface CoupleRow {
  groom: string;
  bride: string;
  date: string;
  venue: string;
  hall: string;
}

interface SettingsRow {
  auto_next: number;
  show_lyrics: number;
  lyric_size: number;
  keep_pitch: number;
  output_device: string;
  input_device: string;
  bg_volume: number;
  mic_volume: number;
  vocal_off_by_default: number;
  crossfade: number;
}

interface QueueRow {
  id: string;
  song_id: string;
  version: number;
  requested_by: string;
  note: string;
}

interface HistoryRow {
  id: string;
  song_id: string;
  title: string;
  artist: string;
  singer: string;
  sung_at: string;
  song_key: string;
}

interface SongRow {
  id: string;
  code: string;
  title: string;
  artist: string;
  duration: number;
  genre: string;
  voice: string;
  song_key: string;
}

interface MetaRow {
  key: string;
  value: string;
}

interface MusicRequestRow {
  id: string;
  song_title: string;
  artist: string;
  guest_name: string;
  table_number: string;
  status: string;
  song_id: string | null;
  song_code: string | null;
  source_provider: string | null;
  source_track_id: string | null;
  youtube_video_id: string | null;
  thumbnail_url: string | null;
  song_duration: number;
  song_genre: string | null;
  song_voice: string | null;
  song_key: string | null;
  validation_status: string;
  validation_error: string | null;
  client_key: string;
  submitted_at: string;
  processed_at: string | null;
  queue_entry_id: string | null;
  rejection_reason: string | null;
}

function mapMusicRequestRow(row: MusicRequestRow): MusicRequest {
  const status: MusicRequestStatus =
    row.status === "APPROVED" ||
    row.status === "REJECTED" ||
    row.status === "CANCELLED" ||
    row.status === "PLAYING" ||
    row.status === "COMPLETED"
      ? row.status
      : "PENDING";
  const validationStatus: MusicRequestValidationStatus =
    row.validation_status === "VALID" ||
    row.validation_status === "UNAVAILABLE" ||
    row.validation_status === "INVALID"
      ? row.validation_status
      : "UNRESOLVED";
  const sourceProvider =
    row.source_provider === "youtube" || row.source_provider === "local"
      ? row.source_provider
      : null;

  return {
    id: row.id,
    songTitle: row.song_title,
    artist: row.artist ?? "",
    guestName: row.guest_name ?? "",
    tableNumber: row.table_number ?? "",
    status,
    songId: row.song_id,
    songCode: row.song_code,
    sourceProvider,
    sourceTrackId: row.source_track_id,
    youtubeVideoId: row.youtube_video_id,
    thumbnailUrl: row.thumbnail_url,
    songDuration: row.song_duration ?? 0,
    songGenre: (row.song_genre as Genre | null) ?? null,
    songVoice: (row.song_voice as Song["voice"] | null) ?? null,
    songKey: row.song_key,
    validationStatus,
    validationError: row.validation_error,
    clientKey: row.client_key ?? "",
    submittedAt: row.submitted_at,
    processedAt: row.processed_at,
    queueEntryId: row.queue_entry_id,
    rejectionReason: row.rejection_reason,
  };
}

async function ensureCoupleRow(db: SqlDatabase, couple: CoupleInfo): Promise<void> {
  await db.execute(
    `INSERT OR IGNORE INTO couple (id, groom, bride, date, venue, hall, room)
     VALUES (1, '', '', '', '', '')`,
  );
  await db.execute(
    `UPDATE couple
        SET groom = $1, bride = $2, date = $3, venue = $4, hall = $5
      WHERE id = 1`,
    [couple.groom, couple.bride, couple.date, couple.venue, couple.hall],
  );
}

async function readSnapshot(db: SqlDatabase): Promise<DbSnapshot | null> {
  const coupleRows = await db.select<CoupleRow[]>(
    "SELECT groom, bride, date, venue, hall FROM couple WHERE id = 1",
  );
  const settingsRows = await db.select<SettingsRow[]>(
    `SELECT auto_next, show_lyrics, lyric_size, keep_pitch, output_device,
            input_device, bg_volume, mic_volume, vocal_off_by_default,
            crossfade
       FROM settings WHERE id = 1`,
  );

  const queueRows = await db.select<QueueRow[]>(
    `SELECT id, song_id, version, requested_by, note
       FROM queue_entries ORDER BY position ASC`,
  );

  const historyRows = await db.select<HistoryRow[]>(
    `SELECT id, song_id, title, artist, singer, sung_at, song_key
       FROM history ORDER BY position ASC`,
  );

  const songRows = await db.select<SongRow[]>(
    `SELECT id, code, title, artist, duration, genre, voice, song_key
       FROM songs`,
  );

  const metaRows = await db.select<MetaRow[]>(
    `SELECT key, value FROM app_meta
      WHERE key IN ('couple_logo_url', 'youtube_karaoke_only', 'welcome_media_config', 'song_validation_meta')`,
  );

  if (
    coupleRows.length === 0 &&
    settingsRows.length === 0 &&
    queueRows.length === 0 &&
    historyRows.length === 0 &&
    songRows.length === 0 &&
    metaRows.length === 0
  ) {
    return null;
  }

  const metaMap = new Map(metaRows.map((row) => [row.key, row.value]));
  const persistedValidationMeta = parseSongValidationMetaMap(
    metaMap.get("song_validation_meta"),
  );
  // Seed confirmed restrictions into the runtime validation cache so stale data never overrides them.
  for (const [vid, meta] of Object.entries(persistedValidationMeta)) {
    if (
      meta.status === "NOT_EMBEDDABLE" ||
      meta.status === "UNAVAILABLE" ||
      meta.status === "NOT_KARAOKE" ||
      meta.status === "REJECTED"
    ) {
      seedConfirmedRestrictionInCache(
        vid,
        meta.status,
        meta.reason ?? null,
        meta.validatedAt ?? null,
        meta.failureClass,
      );
    }
  }

  const storedSongs = new Map<string, Song>();
  for (const row of songRows) {
    const youtubeVideoId = row.id.startsWith("yt-") ? row.id.slice(3) : undefined;
    const cachedValidation = youtubeVideoId
      ? getCachedYouTubeValidation(youtubeVideoId)
      : null;
    const storedMeta = youtubeVideoId
      ? persistedValidationMeta[youtubeVideoId]
      : undefined;

    let youtubeValidationStatus: YouTubeValidationStatus | undefined;
    let youtubeFailureClass: YouTubeEligibilityFailureClass | null | undefined;
    let youtubeIframeVerified: boolean | undefined;
    let youtubeValidationReason: string | null | undefined;
    let youtubeValidatedAt: string | null | undefined;
    let youtubeNeedsRevalidation: boolean | undefined;

    if (youtubeVideoId) {
      if (cachedValidation) {
        youtubeValidationStatus = cachedValidation.status;
        youtubeFailureClass = cachedValidation.failureClass ?? null;
        youtubeIframeVerified = cachedValidation.iframeVerified === true;
        youtubeValidationReason = cachedValidation.reason;
        youtubeValidatedAt = cachedValidation.validatedAt;
        youtubeNeedsRevalidation = cachedValidation.needsRevalidation;
      } else if (storedMeta) {
        const normalizedStatus =
          (storedMeta.status as string) === "VALID"
            ? "VALID_KARAOKE"
            : storedMeta.status;
        const verified = storedMeta.iframeVerified === true;
        // Unknown eligibility (e.g., legacy records without IFrame verification) must never be treated as valid.
        if (normalizedStatus === "VALID_KARAOKE" && !verified) {
          youtubeValidationStatus = "UNVERIFIED";
          youtubeFailureClass = "UNKNOWN_ELIGIBILITY";
          youtubeIframeVerified = false;
          youtubeValidationReason =
            "Chưa xác minh khả năng phát nhúng qua YouTube IFrame Player API.";
          youtubeValidatedAt = storedMeta.validatedAt ?? null;
          youtubeNeedsRevalidation = true;
        } else {
          youtubeValidationStatus = normalizedStatus;
          youtubeFailureClass = storedMeta.failureClass ?? null;
          youtubeIframeVerified = verified;
          youtubeValidationReason = storedMeta.reason ?? null;
          youtubeValidatedAt = storedMeta.validatedAt ?? null;
          youtubeNeedsRevalidation = storedMeta.needsRevalidation ?? false;
        }
      } else {
        youtubeValidationStatus = "UNVERIFIED";
        youtubeFailureClass = "UNKNOWN_ELIGIBILITY";
        youtubeIframeVerified = false;
        youtubeValidationReason =
          "Trạng thái khả dụng chưa được xác minh.";
        youtubeNeedsRevalidation = true;
      }
    }

    storedSongs.set(row.id, {
      id: row.id,
      code: row.code,
      title: row.title,
      artist: row.artist,
      duration: row.duration,
      genre: row.genre as Genre,
      voice: row.voice as Song["voice"],
      key: row.song_key,
      youtubeVideoId,
      thumbnailUrl: youtubeVideoId
        ? `https://i.ytimg.com/vi/${youtubeVideoId}/mqdefault.jpg`
        : undefined,
      source: youtubeVideoId ? "youtube" : undefined,
      youtubeValidationStatus,
      youtubeFailureClass,
      youtubeIframeVerified,
      youtubeValidationReason,
      youtubeValidatedAt,
      youtubeNeedsRevalidation,
      youtubeRightsReviewRequired: youtubeVideoId ? true : undefined,
    });
  }

  const s = settingsRows[0];
  const youtubeKaraokeOnlyRaw = metaMap.get("youtube_karaoke_only");
  const youtubeKaraokeOnly =
    youtubeKaraokeOnlyRaw === undefined
      ? DEFAULT_SETTINGS.youtubeKaraokeOnly
      : youtubeKaraokeOnlyRaw !== "0";

  let welcomeMedia: WelcomeMediaConfig | null = null;
  const welcomeMediaRaw = metaMap.get("welcome_media_config");
  if (welcomeMediaRaw) {
    try {
      welcomeMedia = parseWelcomeMediaConfig(JSON.parse(welcomeMediaRaw));
    } catch {
      welcomeMedia = null;
    }
  }

  const settings: AppSettings = s
    ? {
        autoNext: !!s.auto_next,
        showLyrics: !!s.show_lyrics,
        lyricSize: s.lyric_size,
        keepPitch: !!s.keep_pitch,
        outputDevice: s.output_device || DEFAULT_SETTINGS.outputDevice,
        inputDevice: s.input_device || DEFAULT_SETTINGS.inputDevice,
        bgVolume: s.bg_volume,
        micVolume: s.mic_volume,
        vocalOffByDefault: !!s.vocal_off_by_default,
        crossfade: !!s.crossfade,
        youtubeKaraokeOnly,
        welcomeMedia,
      }
    : {
        ...DEFAULT_SETTINGS,
        youtubeKaraokeOnly,
        welcomeMedia,
      };

  const queue: QueueEntry[] = queueRows.flatMap((row) => {
    const song = storedSongs.get(row.song_id);
    return song
      ? [
          {
            id: row.id,
            song,
            version: row.version,
            requestedBy: row.requested_by,
            note: row.note || undefined,
          },
        ]
      : [];
  });

  const storedCouple = coupleRows[0];
  const logoUrl = metaMap.get("couple_logo_url") ?? "";
  return {
    couple: storedCouple
      ? {
          ...DEFAULT_COUPLE,
          ...storedCouple,
          groom: storedCouple.groom ?? "",
          bride: storedCouple.bride ?? "",
          logoUrl,
        }
      : { ...DEFAULT_COUPLE, logoUrl },
    settings,
    queue,
    history: historyRows.map((row) => ({
      id: row.id,
      songId: row.song_id,
      title: row.title,
      artist: row.artist,
      singer: row.singer,
      sungAt: row.sung_at,
      songKey: row.song_key,
    })),
  };
}

async function saveWeddingIdentityInternal(couple: CoupleInfo): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.execute("BEGIN TRANSACTION");
    await ensureCoupleRow(db, couple);
    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('couple_logo_url', $1)`,
      [couple.logoUrl ?? ""],
    );
    await db.execute("COMMIT");
    return true;
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] Không lưu được thông tin tiệc cưới vào SQLite:", error);
    return false;
  }
}

async function saveSnapshotInternal(snapshot: DbSnapshot): Promise<boolean> {
  if (!validateDbSnapshot(snapshot)) {
    console.error("[db] Refusing to persist an invalid database snapshot.");
    return false;
  }
  const db = await getDb();
  if (!db) return false;

  try {
    await db.execute("BEGIN TRANSACTION");
    await db.execute("DELETE FROM queue_entries");
    await db.execute("DELETE FROM history");

    for (let index = 0; index < snapshot.queue.length; index += 1) {
      const entry = snapshot.queue[index];
      const { song } = entry;
      await db.execute(
        `INSERT OR REPLACE INTO songs
           (id, code, title, artist, duration, genre, voice, song_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          song.id,
          song.code,
          song.title,
          song.artist,
          song.duration,
          song.genre,
          song.voice,
          song.key,
        ],
      );
      await db.execute(
        `INSERT OR REPLACE INTO queue_entries
           (id, song_id, version, requested_by, note, position)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          entry.id,
          song.id,
          entry.version,
          entry.requestedBy,
          entry.note ?? "",
          index,
        ],
      );
    }

    for (let index = 0; index < snapshot.history.length; index += 1) {
      const entry = snapshot.history[index];
      await db.execute(
        `INSERT OR REPLACE INTO history
           (id, song_id, title, artist, singer, sung_at, song_key, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          entry.id,
          entry.songId,
          entry.title,
          entry.artist,
          entry.singer,
          entry.sungAt,
          entry.songKey,
          index,
        ],
      );
    }

    const { couple, settings } = snapshot;
    await ensureCoupleRow(db, couple);

    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('couple_logo_url', $1)`,
      [couple.logoUrl ?? ""],
    );

    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('youtube_karaoke_only', $1)`,
      [settings.youtubeKaraokeOnly ? "1" : "0"],
    );

    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('welcome_media_config', $1)`,
      [settings.welcomeMedia ? JSON.stringify(settings.welcomeMedia) : ""],
    );

    const existingMetaRows = await db.select<MetaRow[]>(
      `SELECT key, value FROM app_meta WHERE key = 'song_validation_meta'`,
    );
    const validationMetaMap = parseSongValidationMetaMap(existingMetaRows[0]?.value);
    for (const entry of snapshot.queue) {
      const ytId = entry.song.youtubeVideoId?.trim();
      if (!ytId || !entry.song.youtubeValidationStatus) continue;
      const existing = validationMetaMap[ytId];
      // Prevent stale VALID_KARAOKE data from overriding a confirmed restriction.
      const existingIsConfirmedRestriction =
        existing &&
        (existing.status === "NOT_EMBEDDABLE" ||
          existing.status === "UNAVAILABLE" ||
          existing.status === "NOT_KARAOKE" ||
          existing.status === "REJECTED");
      if (
        existingIsConfirmedRestriction &&
        entry.song.youtubeValidationStatus === "VALID_KARAOKE"
      ) {
        continue;
      }
      validationMetaMap[ytId] = {
        status: entry.song.youtubeValidationStatus,
        failureClass: entry.song.youtubeFailureClass ?? null,
        iframeVerified: entry.song.youtubeIframeVerified === true,
        reason: entry.song.youtubeValidationReason ?? null,
        validatedAt: entry.song.youtubeValidatedAt ?? new Date().toISOString(),
        needsRevalidation: entry.song.youtubeNeedsRevalidation ?? false,
      };
    }
    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('song_validation_meta', $1)`,
      [JSON.stringify(validationMetaMap)],
    );

    await db.execute(
      `INSERT INTO settings
         (id, auto_next, show_lyrics, lyric_size, keep_pitch, output_device,
          input_device, bg_volume, mic_volume, vocal_off_by_default, crossfade)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT(id) DO UPDATE SET
           auto_next = excluded.auto_next,
           show_lyrics = excluded.show_lyrics,
           lyric_size = excluded.lyric_size,
           keep_pitch = excluded.keep_pitch,
           output_device = excluded.output_device,
           input_device = excluded.input_device,
           bg_volume = excluded.bg_volume,
           mic_volume = excluded.mic_volume,
           vocal_off_by_default = excluded.vocal_off_by_default,
           crossfade = excluded.crossfade`,
      [
        settings.autoNext ? 1 : 0,
        settings.showLyrics ? 1 : 0,
        settings.lyricSize,
        settings.keepPitch ? 1 : 0,
        settings.outputDevice,
        settings.inputDevice,
        settings.bgVolume,
        settings.micVolume,
        settings.vocalOffByDefault ? 1 : 0,
        settings.crossfade ? 1 : 0,
      ],
    );

    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('last_saved_at', $1)`,
      [new Date().toISOString()],
    );
    await db.execute("COMMIT");
    return true;
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] Không lưu được dữ liệu vào SQLite:", error);
    return false;
  }
}

async function resetWeddingEventDataInternal(): Promise<void> {
  const db = await getDb();
  if (!db) return;

  try {
    await db.execute("BEGIN IMMEDIATE");
    await db.execute("DELETE FROM queue_entries");
    await db.execute("DELETE FROM history");
    await ensureCoupleRow(db, { ...DEFAULT_COUPLE });
    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('couple_logo_url', '')`,
    );
    await db.execute("COMMIT");
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] Không thể xoá dữ liệu buổi tiệc:", error);
  }
}

async function initializeDatabaseInternal(): Promise<DatabaseInitialization> {
  if (!isTauriRuntime()) return { status: "unavailable" };

  const db = await getDb();
  if (!db) return { status: "error" };

  try {
    const snapshot = await readSnapshot(db);
    if (snapshot && !validateDbSnapshot(snapshot)) {
      throw new Error("SQLite returned a snapshot with an invalid shape.");
    }
    return { status: "ready", snapshot };
  } catch (error) {
    console.error("[db] Không đọc được dữ liệu SQLite:", error);
    return { status: "error" };
  }
}

async function listMusicRequestsFromDbInternal(): Promise<MusicRequest[] | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select<MusicRequestRow[]>(
    `SELECT id, song_title, artist, guest_name, table_number, status,
            song_id, song_code, source_provider, source_track_id, youtube_video_id,
            thumbnail_url, song_duration, song_genre, song_voice, song_key,
            validation_status, validation_error, client_key,
            submitted_at, processed_at, queue_entry_id, rejection_reason
       FROM music_requests
      ORDER BY submitted_at DESC`,
  );
  return rows.map(mapMusicRequestRow);
}

async function insertMusicRequestToDbInternal(
  request: MusicRequest,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = await getDb();
  if (!db) {
    return { ok: false, error: "SQLite is unavailable; the request was not saved." };
  }

  try {
    await db.execute("BEGIN IMMEDIATE");
    await db.execute(
      `INSERT INTO music_requests (
         id, song_title, artist, guest_name, table_number, status,
         song_id, song_code, source_provider, source_track_id, youtube_video_id,
         thumbnail_url, song_duration, song_genre, song_voice, song_key,
         validation_status, validation_error, client_key,
         submitted_at, processed_at, queue_entry_id, rejection_reason
       ) VALUES (
         $1, $2, $3, $4, $5, 'PENDING',
         $6, $7, $8, $9, $10,
         $11, $12, $13, $14, $15,
         $16, $17, $18,
         $19, NULL, NULL, NULL
       )`,
      [
        request.id,
        request.songTitle,
        request.artist,
        request.guestName,
        request.tableNumber,
        request.songId ?? null,
        request.songCode ?? null,
        request.sourceProvider ?? null,
        request.sourceTrackId ?? null,
        request.youtubeVideoId ?? null,
        request.thumbnailUrl ?? null,
        request.songDuration ?? 0,
        request.songGenre ?? null,
        request.songVoice ?? null,
        request.songKey ?? null,
        request.validationStatus,
        request.validationError ?? null,
        request.clientKey ?? "",
        request.submittedAt,
      ],
    );
    await db.execute("COMMIT");
    return { ok: true };
  } catch (error) {
    await rollbackAfterFailure(db, error);
    const message =
      error instanceof Error
        ? error.message
        : "Không thể lưu yêu cầu bài hát vào cơ sở dữ liệu SQLite.";
    console.error("[db] insertMusicRequestToDb failed:", error);
    return { ok: false, error: message };
  }
}

async function updateMusicRequestResolutionInDbInternal(
  requestId: string,
  patch: Pick<
    MusicRequest,
    | "songTitle"
    | "artist"
    | "songId"
    | "songCode"
    | "sourceProvider"
    | "sourceTrackId"
    | "youtubeVideoId"
    | "thumbnailUrl"
    | "songDuration"
    | "songGenre"
    | "songVoice"
    | "songKey"
    | "validationStatus"
    | "validationError"
  >,
): Promise<{ ok: true } | { ok: false; code: "NOT_FOUND" | "ALREADY_PROCESSED" | "DB_ERROR"; error: string }> {
  const db = await getDb();
  if (!db) {
    return { ok: false, code: "DB_ERROR", error: "SQLite is unavailable; no update was saved." };
  }

  try {
    await db.execute("BEGIN IMMEDIATE");
    const rows = await db.select<Array<{ status: string }>>(
      "SELECT status FROM music_requests WHERE id = $1",
      [requestId],
    );
    if (rows.length === 0) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Không tìm thấy yêu cầu bài hát trong cơ sở dữ liệu.",
      };
    }
    if (rows[0].status !== "PENDING") {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "ALREADY_PROCESSED",
        error: "Yêu cầu này đã được xử lý và không thể cập nhật nguồn phát.",
      };
    }

    await db.execute(
      `UPDATE music_requests
          SET song_title = $1,
              artist = $2,
              song_id = $3,
              song_code = $4,
              source_provider = $5,
              source_track_id = $6,
              youtube_video_id = $7,
              thumbnail_url = $8,
              song_duration = $9,
              song_genre = $10,
              song_voice = $11,
              song_key = $12,
              validation_status = $13,
              validation_error = $14
        WHERE id = $15 AND status = 'PENDING'`,
      [
        patch.songTitle,
        patch.artist,
        patch.songId ?? null,
        patch.songCode ?? null,
        patch.sourceProvider ?? null,
        patch.sourceTrackId ?? null,
        patch.youtubeVideoId ?? null,
        patch.thumbnailUrl ?? null,
        patch.songDuration ?? 0,
        patch.songGenre ?? null,
        patch.songVoice ?? null,
        patch.songKey ?? null,
        patch.validationStatus,
        patch.validationError ?? null,
        requestId,
      ],
    );
    await db.execute("COMMIT");
    return { ok: true };
  } catch (error) {
    await rollbackAfterFailure(db, error);
    const message =
      error instanceof Error
        ? error.message
        : "Không thể cập nhật thông tin bài hát trong SQLite.";
    console.error("[db] updateMusicRequestResolutionInDb failed:", error);
    return { ok: false, code: "DB_ERROR", error: message };
  }
}

export interface AtomicApproveParams {
  requestId: string;
  song: Song;
  queueEntryId: string;
  requestedBy: string;
  note?: string;
  processedAt: string;
}

export type AtomicApproveResult =
  | { ok: true; queueEntryId: string; version: number; position: number }
  | {
      ok: false;
      code:
        | "NOT_FOUND"
        | "ALREADY_PROCESSED"
        | "DUPLICATE_IN_QUEUE"
        | "DB_ERROR";
      error: string;
    };

async function approveMusicRequestInDbInternal(
  params: AtomicApproveParams,
): Promise<AtomicApproveResult> {
  const db = await getDb();
  if (!db) {
    return {
      ok: false,
      code: "DB_ERROR",
      error: "SQLite is unavailable; the request was not approved.",
    };
  }

  try {
    await db.execute("BEGIN IMMEDIATE");

    const reqRows = await db.select<
      Array<{ status: string; queue_entry_id: string | null }>
    >(
      "SELECT status, queue_entry_id FROM music_requests WHERE id = $1",
      [params.requestId],
    );
    if (reqRows.length === 0) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Không tìm thấy yêu cầu bài hát.",
      };
    }
    if (reqRows[0].status !== "PENDING" || reqRows[0].queue_entry_id) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "ALREADY_PROCESSED",
        error: "Yêu cầu này đã được xử lý trước đó.",
      };
    }

    const existingQueue = await db.select<Array<{ id: string }>>(
      "SELECT id FROM queue_entries WHERE song_id = $1 LIMIT 1",
      [params.song.id],
    );
    if (existingQueue.length > 0) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "DUPLICATE_IN_QUEUE",
        error: `“${params.song.title}” đã có trong hàng chờ Karaoke.`,
      };
    }

    const statsRows = await db.select<
      Array<{ max_pos: number | null; max_ver: number | null }>
    >(
      "SELECT MAX(position) AS max_pos, MAX(version) AS max_ver FROM queue_entries",
    );
    const nextPosition = (statsRows[0]?.max_pos ?? -1) + 1;
    const nextVersion = (statsRows[0]?.max_ver ?? 0) + 1;

    await db.execute(
      `INSERT OR REPLACE INTO songs
         (id, code, title, artist, duration, genre, voice, song_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        params.song.id,
        params.song.code,
        params.song.title,
        params.song.artist,
        params.song.duration,
        params.song.genre,
        params.song.voice,
        params.song.key,
      ],
    );

    await db.execute(
      `INSERT INTO queue_entries
         (id, song_id, version, requested_by, note, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.queueEntryId,
        params.song.id,
        nextVersion,
        params.requestedBy,
        params.note ?? "",
        nextPosition,
      ],
    );

    await db.execute(
      `UPDATE music_requests
          SET status = 'APPROVED',
              processed_at = $1,
              queue_entry_id = $2
        WHERE id = $3 AND status = 'PENDING'`,
      [params.processedAt, params.queueEntryId, params.requestId],
    );

    await db.execute("COMMIT");
    return {
      ok: true,
      queueEntryId: params.queueEntryId,
      version: nextVersion,
      position: nextPosition,
    };
  } catch (error) {
    await rollbackAfterFailure(db, error);
    const message =
      error instanceof Error
        ? error.message
        : "Giao dịch cơ sở dữ liệu thất bại khi duyệt yêu cầu.";
    console.error("[db] approveMusicRequestInDb failed:", error);
    return { ok: false, code: "DB_ERROR", error: message };
  }
}

async function rejectMusicRequestInDbInternal(params: {
  requestId: string;
  processedAt: string;
  rejectionReason?: string,
}): Promise<
  | { ok: true }
  | { ok: false; code: "NOT_FOUND" | "ALREADY_PROCESSED" | "DB_ERROR"; error: string }
> {
  const db = await getDb();
  if (!db) {
    return { ok: false, code: "DB_ERROR", error: "SQLite is unavailable; no rejection was saved." };
  }

  try {
    await db.execute("BEGIN IMMEDIATE");
    const reqRows = await db.select<Array<{ status: string }>>(
      "SELECT status FROM music_requests WHERE id = $1",
      [params.requestId],
    );
    if (reqRows.length === 0) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Không tìm thấy yêu cầu bài hát.",
      };
    }
    if (reqRows[0].status !== "PENDING") {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "ALREADY_PROCESSED",
        error: "Yêu cầu này đã được xử lý trước đó.",
      };
    }

    await db.execute(
      `UPDATE music_requests
          SET status = 'REJECTED',
              processed_at = $1,
              rejection_reason = $2
        WHERE id = $3 AND status = 'PENDING'`,
      [params.processedAt, params.rejectionReason ?? null, params.requestId],
    );

    await db.execute("COMMIT");
    return { ok: true };
  } catch (error) {
    await rollbackAfterFailure(db, error);
    const message =
      error instanceof Error
        ? error.message
        : "Giao dịch cơ sở dữ liệu thất bại khi từ chối yêu cầu.";
    console.error("[db] rejectMusicRequestInDb failed:", error);
    return { ok: false, code: "DB_ERROR", error: message };
  }
}

async function revertMusicRequestApprovalInDbInternal(params: {
  requestId: string;
  queueEntryId: string,
}): Promise<void> {
  const db = await getDb();
  if (!db) return;

  try {
    await db.execute("BEGIN IMMEDIATE");
    await db.execute("DELETE FROM queue_entries WHERE id = $1", [
      params.queueEntryId,
    ]);
    await db.execute(
      `UPDATE music_requests
          SET status = 'PENDING',
              processed_at = NULL,
              queue_entry_id = NULL
        WHERE id = $1 AND queue_entry_id = $2`,
      [params.requestId, params.queueEntryId],
    );
    await db.execute("COMMIT");
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] revertMusicRequestApprovalInDb failed:", error);
  }
}

async function cancelMusicRequestInDbInternal(params: {
  requestId: string;
  processedAt: string;
  reason?: string,
}): Promise<
  | { ok: true; removedQueueEntryId: string | null }
  | { ok: false; code: "NOT_FOUND" | "ALREADY_PROCESSED" | "DB_ERROR"; error: string }
> {
  const db = await getDb();
  if (!db) {
    return { ok: false, code: "DB_ERROR", error: "SQLite is unavailable; no cancellation was saved." };
  }

  try {
    await db.execute("BEGIN IMMEDIATE");
    const rows = await db.select<
      Array<{ status: string; queue_entry_id: string | null }>
    >(
      "SELECT status, queue_entry_id FROM music_requests WHERE id = $1",
      [params.requestId],
    );
    if (rows.length === 0) {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Không tìm thấy đăng ký Karaoke.",
      };
    }

    const current = rows[0];
    if (current.status !== "PENDING" && current.status !== "APPROVED") {
      await db.execute("ROLLBACK");
      return {
        ok: false,
        code: "ALREADY_PROCESSED",
        error:
          current.status === "PLAYING"
            ? "Bài hát đăng ký đang được phát trên sân khấu và không thể huỷ."
            : "Đăng ký này đã kết thúc và không thể huỷ.",
      };
    }

    if (current.queue_entry_id) {
      await db.execute("DELETE FROM queue_entries WHERE id = $1", [
        current.queue_entry_id,
      ]);
    }

    await db.execute(
      `UPDATE music_requests
          SET status = 'CANCELLED',
              processed_at = $1,
              rejection_reason = $2
        WHERE id = $3 AND status IN ('PENDING', 'APPROVED')`,
      [params.processedAt, params.reason ?? null, params.requestId],
    );

    await db.execute("COMMIT");
    return { ok: true, removedQueueEntryId: current.queue_entry_id };
  } catch (error) {
    await rollbackAfterFailure(db, error);
    const message =
      error instanceof Error
        ? error.message
        : "Giao dịch cơ sở dữ liệu thất bại khi huỷ đăng ký.";
    console.error("[db] cancelMusicRequestInDb failed:", error);
    return { ok: false, code: "DB_ERROR", error: message };
  }
}

async function transitionRegistrationByQueueEntryInDbInternal(params: {
  queueEntryId: string;
  nextStatus: "PLAYING" | "COMPLETED" | "CANCELLED";
  processedAt: string;
  reason?: string,
}): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.execute("BEGIN IMMEDIATE");
    if (params.nextStatus === "PLAYING") {
      await db.execute(
        `UPDATE music_requests
            SET status = 'PLAYING',
                processed_at = $1
          WHERE queue_entry_id = $2 AND status = 'APPROVED'`,
        [params.processedAt, params.queueEntryId],
      );
    } else if (params.nextStatus === "COMPLETED") {
      await db.execute(
        `UPDATE music_requests
            SET status = 'COMPLETED',
                processed_at = $1
          WHERE queue_entry_id = $2 AND status IN ('APPROVED', 'PLAYING')`,
        [params.processedAt, params.queueEntryId],
      );
    } else if (params.nextStatus === "CANCELLED") {
      await db.execute(
        `UPDATE music_requests
            SET status = 'CANCELLED',
                processed_at = $1,
                rejection_reason = COALESCE($2, rejection_reason)
          WHERE queue_entry_id = $3 AND status = 'APPROVED'`,
        [params.processedAt, params.reason ?? null, params.queueEntryId],
      );
    }
    await db.execute("COMMIT");
    return true;
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] transitionRegistrationByQueueEntryInDb failed:", error);
    return false;
  }
}

async function persistSongValidationStatusInternal(params: {
  youtubeVideoId: string;
  status: YouTubeValidationStatus;
  failureClass?: YouTubeEligibilityFailureClass | null;
  iframeVerified?: boolean;
  reason?: string | null;
  validatedAt?: string | null;
  needsRevalidation?: boolean,
}): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const cleanId = params.youtubeVideoId.trim();
  if (!cleanId) return;

  try {
    await db.execute("BEGIN IMMEDIATE");
    const rows = await db.select<MetaRow[]>(
      `SELECT key, value FROM app_meta WHERE key = 'song_validation_meta'`,
    );
    const map = parseSongValidationMetaMap(rows[0]?.value);
    map[cleanId] = {
      status: params.status,
      failureClass: params.failureClass ?? null,
      iframeVerified: params.iframeVerified ?? false,
      reason: params.reason ?? null,
      validatedAt: params.validatedAt ?? new Date().toISOString(),
      needsRevalidation: params.needsRevalidation ?? false,
    };
    await db.execute(
      `INSERT OR REPLACE INTO app_meta (key, value)
       VALUES ('song_validation_meta', $1)`,
      [JSON.stringify(map)],
    );
    await db.execute("COMMIT");
  } catch (error) {
    await rollbackAfterFailure(db, error);
    console.error("[db] persistSongValidationStatus failed:", error);
  }
}

async function runQueued<T>(
  operationName: string,
  fallback: T,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await databaseOperations.run(operation);
  } catch (error) {
    console.error(`[db] ${operationName} could not run:`, error);
    return fallback;
  }
}

export function saveWeddingIdentity(...args: Parameters<typeof saveWeddingIdentityInternal>) {
  return runQueued("save wedding identity", false, () => saveWeddingIdentityInternal(...args));
}

export function saveSnapshot(...args: Parameters<typeof saveSnapshotInternal>) {
  return runQueued("save snapshot", false, () => saveSnapshotInternal(...args));
}

export function resetWeddingEventData() {
  return runQueued("reset event data", undefined, () => resetWeddingEventDataInternal());
}

export function initializeDatabase() {
  return runQueued<DatabaseInitialization>(
    "initialize database",
    { status: "error" },
    () => initializeDatabaseInternal(),
  );
}

export function retryDatabaseInitialization() {
  if (databaseQuarantined) {
    return Promise.resolve<DatabaseInitialization>({ status: "error" });
  }
  dbPromise = null;
  return initializeDatabase();
}

export function listMusicRequestsFromDb(...args: Parameters<typeof listMusicRequestsFromDbInternal>) {
  return runQueued("list music requests", null, () => listMusicRequestsFromDbInternal(...args));
}

export function insertMusicRequestToDb(...args: Parameters<typeof insertMusicRequestToDbInternal>) {
  return runQueued(
    "insert music request",
    { ok: false as const, error: "SQLite operation was not completed." },
    () => insertMusicRequestToDbInternal(...args),
  );
}

export function updateMusicRequestResolutionInDb(
  ...args: Parameters<typeof updateMusicRequestResolutionInDbInternal>
) {
  return runQueued(
    "update music request resolution",
    { ok: false as const, code: "DB_ERROR" as const, error: "SQLite operation was not completed." },
    () => updateMusicRequestResolutionInDbInternal(...args),
  );
}

export function approveMusicRequestInDb(...args: Parameters<typeof approveMusicRequestInDbInternal>) {
  return runQueued(
    "approve music request",
    { ok: false as const, code: "DB_ERROR" as const, error: "SQLite operation was not completed." },
    () => approveMusicRequestInDbInternal(...args),
  );
}

export function rejectMusicRequestInDb(...args: Parameters<typeof rejectMusicRequestInDbInternal>) {
  return runQueued(
    "reject music request",
    { ok: false as const, code: "DB_ERROR" as const, error: "SQLite operation was not completed." },
    () => rejectMusicRequestInDbInternal(...args),
  );
}

export function revertMusicRequestApprovalInDb(
  ...args: Parameters<typeof revertMusicRequestApprovalInDbInternal>
) {
  return runQueued("revert music request approval", undefined, () => revertMusicRequestApprovalInDbInternal(...args));
}

export function cancelMusicRequestInDb(...args: Parameters<typeof cancelMusicRequestInDbInternal>) {
  return runQueued(
    "cancel music request",
    { ok: false as const, code: "DB_ERROR" as const, error: "SQLite operation was not completed." },
    () => cancelMusicRequestInDbInternal(...args),
  );
}

export function transitionRegistrationByQueueEntryInDb(
  ...args: Parameters<typeof transitionRegistrationByQueueEntryInDbInternal>
) {
  return runQueued("transition music request", false, () => transitionRegistrationByQueueEntryInDbInternal(...args));
}

export function persistSongValidationStatus(
  ...args: Parameters<typeof persistSongValidationStatusInternal>
) {
  return runQueued("persist song validation", undefined, () => persistSongValidationStatusInternal(...args));
}

let shutdownFlush: (() => Promise<void>) | null = null;
export function registerDatabaseShutdownFlush(flush: () => Promise<void>): () => void {
  shutdownFlush = flush;
  return () => {
    if (shutdownFlush === flush) shutdownFlush = null;
  };
}

let shutdownPromise: Promise<void> | null = null;
let shutdownFlushCompleted = false;
export function shutdownDatabase(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    if (!shutdownFlushCompleted && shutdownFlush) {
      await shutdownFlush();
      shutdownFlushCompleted = true;
    }
    await databaseOperations.stopAndDrain();
    const db = dbPromise ? await dbPromise : null;
    if (db?.close) {
      try {
        const closed = await db.close();
        if (!closed) console.error("[db] SQLite plugin reported that the connection pool did not close.");
      } catch (error) {
        // All accepted writes have drained; report close failure but don't discard committed data by blocking app exit.
        console.error("[db] Could not close the SQLite connection pool after draining:", error);
      }
    }
  })().catch((error) => {
    console.error("[db] Could not flush and close SQLite cleanly:", error);
    shutdownPromise = null;
    throw error;
  });
  return shutdownPromise;
}