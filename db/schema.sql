-- Schema PostgreSQL untuk SCAN-ESAI FISIKA KELAS X (Vercel Production)
-- Jalankan SQL ini pada database PostgreSQL (Vercel Postgres / Neon / Supabase),
-- atau biarkan backend menjalankannya secara otomatis saat cold start pertama.

CREATE TABLE IF NOT EXISTS app_state_students (
  student_id TEXT PRIMARY KEY,
  class_code TEXT NOT NULL,
  student_no INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  record_json JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sheets_synced_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_students_class_no
  ON app_state_students (class_code, student_no);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action TEXT NOT NULL,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  class_code TEXT NOT NULL,
  detail TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_timestamp
  ON activity_logs (timestamp DESC);

CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  action_type TEXT NOT NULL,
  student_id TEXT NOT NULL,
  class_code TEXT NOT NULL,
  payload_json JSONB,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS sheets_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  spreadsheet_id TEXT NOT NULL,
  spreadsheet_title TEXT NOT NULL,
  spreadsheet_url TEXT NOT NULL,
  connected_email TEXT,
  last_synced_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_sessions (
  session_id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  encrypted_refresh_token TEXT,
  encrypted_access_token TEXT,
  token_expires_at TIMESTAMPTZ,
  scope TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS processed_idempotency_keys (
  idempotency_key TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
