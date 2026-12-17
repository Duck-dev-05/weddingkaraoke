-- ViKara Wedding — Consolidated SQLite Schema (Single File)
-- Applied automatically by tauri-plugin-sql on first launch.

CREATE TABLE IF NOT EXISTS couple (
  id INTEGER PRIMARY KEY,
  groom TEXT NOT NULL,
  bride TEXT NOT NULL,
  date TEXT NOT NULL,
  venue TEXT NOT NULL,
  hall TEXT NOT NULL,
  room TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_identity (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  room_code TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  duration INTEGER NOT NULL,
  genre TEXT NOT NULL,
  voice TEXT NOT NULL,
  song_key TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS queue_entries (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  requested_by TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wishes (
  id TEXT PRIMARY KEY,
  guest TEXT NOT NULL,
  table_number TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  time_label TEXT NOT NULL,
  hearts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  origin TEXT NOT NULL DEFAULT 'guest-qr',
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  singer TEXT NOT NULL,
  sung_at TEXT NOT NULL,
  song_key TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY,
  auto_next INTEGER NOT NULL DEFAULT 1,
  show_lyrics INTEGER NOT NULL DEFAULT 1,
  lyric_size INTEGER NOT NULL DEFAULT 100,
  keep_pitch INTEGER NOT NULL DEFAULT 0,
  output_device TEXT NOT NULL DEFAULT 'default',
  input_device TEXT NOT NULL DEFAULT 'default',
  bg_volume INTEGER NOT NULL DEFAULT 80,
  mic_volume INTEGER NOT NULL DEFAULT 75,
  vocal_off_by_default INTEGER NOT NULL DEFAULT 1,
  crossfade INTEGER NOT NULL DEFAULT 1,
  show_wishes_on_tv INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tv_wishes (
  wish_id TEXT PRIMARY KEY REFERENCES wishes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS music_requests (
  id TEXT PRIMARY KEY,
  song_title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  guest_name TEXT NOT NULL DEFAULT '',
  table_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PLAYING', 'COMPLETED')
  ),
  song_id TEXT,
  song_code TEXT,
  source_provider TEXT,
  source_track_id TEXT,
  youtube_video_id TEXT,
  thumbnail_url TEXT,
  song_duration INTEGER NOT NULL DEFAULT 0,
  song_genre TEXT,
  song_voice TEXT,
  song_key TEXT,
  validation_status TEXT NOT NULL DEFAULT 'UNRESOLVED'
    CHECK (validation_status IN ('VALID', 'UNRESOLVED', 'UNAVAILABLE', 'INVALID')),
  validation_error TEXT,
  client_key TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL,
  processed_at TEXT,
  queue_entry_id TEXT,
  rejection_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_queue_position ON queue_entries(position);
CREATE INDEX IF NOT EXISTS idx_wishes_position ON wishes(position);
CREATE INDEX IF NOT EXISTS idx_history_position ON history(position);
CREATE INDEX IF NOT EXISTS idx_tv_wishes_position ON tv_wishes(position);
CREATE INDEX IF NOT EXISTS idx_music_requests_status ON music_requests(status);
CREATE INDEX IF NOT EXISTS idx_music_requests_submitted_at ON music_requests(submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_music_requests_queue_entry_id ON music_requests(queue_entry_id);
