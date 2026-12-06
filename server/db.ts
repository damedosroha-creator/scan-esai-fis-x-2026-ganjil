import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { ALL_STUDENTS, STUDENT_BY_ID } from '../src/data/students.ts';
import type {
  ActivityLogEntry,
  AppDatabase,
  GoogleSheetsConfig,
  StudentRecord,
  SyncQueueItem,
} from '../src/types/grading.ts';
import { createEmptyStudentRecord } from '../src/utils/scoring.ts';
import { getDatabaseUrl, getDefaultSpreadsheetId } from './env.ts';

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.resolve('/tmp', 'scan-esai-data')
  : path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'db.json');
const OAUTH_FILE = path.resolve(DATA_DIR, 'oauth_sessions.json');

export interface OAuthSessionRecord {
  sessionId: string;
  userEmail: string;
  encryptedRefreshToken: string | null;
  encryptedAccessToken: string | null;
  tokenExpiresAt: string | null;
  scope: string | null;
  updatedAt: string;
}

let pgPool: Pool | null = null;
let pgSchemaInitialized = false;

function getPgPool(): Pool | null {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl) return null;
  if (!pgPool) {
    const needsSsl =
      !dbUrl.includes('localhost') &&
      !dbUrl.includes('127.0.0.1') &&
      !dbUrl.includes('sslmode=disable');
    pgPool = new Pool({
      connectionString: dbUrl,
      max: 5,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pgPool;
}

export function getDatabaseMode(): 'postgres' | 'file' | 'memory' {
  if (getDatabaseUrl()) return 'postgres';
  return IS_VERCEL ? 'memory' : 'file';
}

async function ensurePgSchema(pool: Pool): Promise<void> {
  if (pgSchemaInitialized) return;
  await pool.query(`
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
  `);
  pgSchemaInitialized = true;
}

function ensureDirs(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
  } catch {
    // Ignore on read-only serverless filesystems
  }
}

function buildInitialDb(): AppDatabase {
  const students: Record<string, StudentRecord> = {};
  for (const s of ALL_STUDENTS) {
    students[s.id] = createEmptyStudentRecord(s);
  }
  const envSheetId = getDefaultSpreadsheetId();
  const initialConfig: GoogleSheetsConfig | null = envSheetId
    ? {
        spreadsheetId: envSheetId,
        spreadsheetTitle: 'DAFTAR NILAI ESAI FISIKA KELAS X',
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${envSheetId}/edit`,
      }
    : null;
  return {
    students,
    activityLogs: [],
    syncQueue: [],
    sheetsConfig: initialConfig,
  };
}

let dbCache: AppDatabase | null = null;
const memoryOAuthSessions = new Map<string, OAuthSessionRecord>();
const memoryIdempotency = new Map<string, unknown>();

function loadLocalOAuthSessions(): Map<string, OAuthSessionRecord> {
  if (memoryOAuthSessions.size > 0) return memoryOAuthSessions;
  try {
    if (fs.existsSync(OAUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(OAUTH_FILE, 'utf-8')) as Record<
        string,
        OAuthSessionRecord
      >;
      for (const [k, v] of Object.entries(parsed)) {
        memoryOAuthSessions.set(k, v);
      }
    }
  } catch {
    // Ignore parse error on optional file cache
  }
  return memoryOAuthSessions;
}

function saveLocalOAuthSessions(): void {
  try {
    ensureDirs();
    const obj = Object.fromEntries(memoryOAuthSessions.entries());
    fs.writeFileSync(OAUTH_FILE, JSON.stringify(obj, null, 2), 'utf-8');
  } catch {
    // Ignore on read-only serverless filesystem
  }
}

function loadLocalDb(): AppDatabase {
  if (dbCache) return dbCache;
  ensureDirs();

  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AppDatabase>;
      const base = buildInitialDb();

      if (parsed.students && typeof parsed.students === 'object') {
        for (const student of ALL_STUDENTS) {
          const existing = parsed.students[student.id];
          if (existing) {
            base.students[student.id] = {
              ...createEmptyStudentRecord(student),
              ...existing,
              version: existing.version ?? 1,
              student,
            };
          }
        }
      }

      base.activityLogs = Array.isArray(parsed.activityLogs)
        ? parsed.activityLogs
        : [];
      base.syncQueue = Array.isArray(parsed.syncQueue) ? parsed.syncQueue : [];
      base.sheetsConfig = parsed.sheetsConfig ?? base.sheetsConfig;

      dbCache = base;
      return dbCache;
    } catch (err) {
      console.error('Failed to parse persisted db.json, initializing fresh store:', err);
    }
  }

  dbCache = buildInitialDb();
  saveLocalDb(dbCache);
  return dbCache;
}

function saveLocalDb(db: AppDatabase): void {
  dbCache = db;
  try {
    ensureDirs();
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch {
    // Fallback to in-memory cache if filesystem is read-only
  }
}

export async function loadDatabase(): Promise<AppDatabase> {
  const pool = getPgPool();
  if (!pool) {
    return loadLocalDb();
  }

  await ensurePgSchema(pool);
  const base = buildInitialDb();

  const [studentRes, logsRes, queueRes, cfgRes] = await Promise.all([
    pool.query('SELECT student_id, record_json, version, sheets_synced_at FROM app_state_students'),
    pool.query(
      'SELECT id, timestamp, action, student_id, student_name, class_code, detail FROM activity_logs ORDER BY timestamp DESC LIMIT 200'
    ),
    pool.query(
      'SELECT id, idempotency_key, action_type, student_id, class_code, queued_at, attempts, last_error FROM sync_queue ORDER BY queued_at ASC'
    ),
    pool.query(
      'SELECT spreadsheet_id, spreadsheet_title, spreadsheet_url, connected_email, last_synced_at FROM sheets_config WHERE id = 1'
    ),
  ]);

  for (const row of studentRes.rows) {
    const s = STUDENT_BY_ID[row.student_id];
    if (!s) continue;
    const rec = row.record_json as StudentRecord;
    base.students[s.id] = {
      ...createEmptyStudentRecord(s),
      ...rec,
      version: Number(row.version ?? rec.version ?? 1),
      sheetsSyncedAt: row.sheets_synced_at
        ? new Date(row.sheets_synced_at).toISOString()
        : rec.sheetsSyncedAt ?? null,
      student: s,
    };
  }

  base.activityLogs = logsRes.rows.map((r) => ({
    id: r.id,
    timestamp: new Date(r.timestamp).toISOString(),
    action: r.action,
    studentId: r.student_id,
    studentName: r.student_name,
    classCode: r.class_code,
    detail: r.detail,
  }));

  base.syncQueue = queueRes.rows.map((q) => ({
    id: q.id,
    idempotencyKey: q.idempotency_key ?? undefined,
    type: q.action_type,
    studentId: q.student_id,
    classCode: q.class_code,
    queuedAt: new Date(q.queued_at).toISOString(),
    attempts: Number(q.attempts ?? 0),
    lastError: q.last_error ?? undefined,
  }));

  if (cfgRes.rows.length > 0) {
    const c = cfgRes.rows[0];
    base.sheetsConfig = {
      spreadsheetId: c.spreadsheet_id,
      spreadsheetTitle: c.spreadsheet_title,
      spreadsheetUrl: c.spreadsheet_url,
      connectedEmail: c.connected_email ?? undefined,
      lastSyncedAt: c.last_synced_at
        ? new Date(c.last_synced_at).toISOString()
        : undefined,
    };
  }

  return base;
}

export async function saveDatabase(db: AppDatabase): Promise<void> {
  const pool = getPgPool();
  if (!pool) {
    saveLocalDb(db);
    return;
  }

  await ensurePgSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Persist modified student records (skip unedited defaults for fast serverless round-trips)
    for (const rec of Object.values(db.students)) {
      if (rec.lastUpdatedAt || rec.photos.length > 0 || rec.totalPoints !== null) {
        await client.query(
          `INSERT INTO app_state_students (student_id, class_code, student_no, student_name, record_json, version, updated_at, sheets_synced_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)
           ON CONFLICT (student_id) DO UPDATE SET
             record_json = EXCLUDED.record_json,
             version = EXCLUDED.version,
             updated_at = NOW(),
             sheets_synced_at = EXCLUDED.sheets_synced_at`,
          [
            rec.student.id,
            rec.student.classCode,
            rec.student.no,
            rec.student.name,
            JSON.stringify(rec),
            rec.version ?? 1,
            rec.sheetsSyncedAt ? new Date(rec.sheetsSyncedAt) : null,
          ]
        );
      }
    }

    // Sync recent activity logs idempotently
    for (const log of db.activityLogs.slice(0, 50)) {
      await client.query(
        `INSERT INTO activity_logs (id, timestamp, action, student_id, student_name, class_code, detail)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          log.id,
          new Date(log.timestamp),
          log.action,
          log.studentId,
          log.studentName,
          log.classCode,
          log.detail,
        ]
      );
    }

    // Sync queue
    await client.query('DELETE FROM sync_queue');
    for (const q of db.syncQueue) {
      await client.query(
        `INSERT INTO sync_queue (id, idempotency_key, action_type, student_id, class_code, queued_at, attempts, last_error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          q.id,
          q.idempotencyKey ?? q.id,
          q.type,
          q.studentId,
          q.classCode,
          new Date(q.queuedAt),
          q.attempts,
          q.lastError ?? null,
        ]
      );
    }

    // Sheets config
    if (db.sheetsConfig) {
      await client.query(
        `INSERT INTO sheets_config (id, spreadsheet_id, spreadsheet_title, spreadsheet_url, connected_email, last_synced_at, updated_at)
         VALUES (1, $1, $2, $3, $4, $5, NOW())
         ON CONFLICT (id) DO UPDATE SET
           spreadsheet_id = EXCLUDED.spreadsheet_id,
           spreadsheet_title = EXCLUDED.spreadsheet_title,
           spreadsheet_url = EXCLUDED.spreadsheet_url,
           connected_email = EXCLUDED.connected_email,
           last_synced_at = EXCLUDED.last_synced_at,
           updated_at = NOW()`,
        [
          db.sheetsConfig.spreadsheetId,
          db.sheetsConfig.spreadsheetTitle,
          db.sheetsConfig.spreadsheetUrl,
          db.sheetsConfig.connectedEmail ?? null,
          db.sheetsConfig.lastSyncedAt ? new Date(db.sheetsConfig.lastSyncedAt) : null,
        ]
      );
    } else {
      await client.query('DELETE FROM sheets_config WHERE id = 1');
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getOAuthSession(
  sessionId: string
): Promise<OAuthSessionRecord | null> {
  const pool = getPgPool();
  if (!pool) {
    return loadLocalOAuthSessions().get(sessionId) ?? null;
  }
  await ensurePgSchema(pool);
  const res = await pool.query(
    `SELECT session_id, user_email, encrypted_refresh_token, encrypted_access_token, token_expires_at, scope, updated_at
     FROM oauth_sessions WHERE session_id = $1`,
    [sessionId]
  );
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  return {
    sessionId: r.session_id,
    userEmail: r.user_email,
    encryptedRefreshToken: r.encrypted_refresh_token,
    encryptedAccessToken: r.encrypted_access_token,
    tokenExpiresAt: r.token_expires_at
      ? new Date(r.token_expires_at).toISOString()
      : null,
    scope: r.scope,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function upsertOAuthSession(
  session: OAuthSessionRecord
): Promise<void> {
  const pool = getPgPool();
  if (!pool) {
    const store = loadLocalOAuthSessions();
    const prev = store.get(session.sessionId);
    store.set(session.sessionId, {
      ...session,
      encryptedRefreshToken:
        session.encryptedRefreshToken ?? prev?.encryptedRefreshToken ?? null,
    });
    saveLocalOAuthSessions();
    return;
  }
  await ensurePgSchema(pool);
  await pool.query(
    `INSERT INTO oauth_sessions (session_id, user_email, encrypted_refresh_token, encrypted_access_token, token_expires_at, scope, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (session_id) DO UPDATE SET
       user_email = EXCLUDED.user_email,
       encrypted_refresh_token = COALESCE(EXCLUDED.encrypted_refresh_token, oauth_sessions.encrypted_refresh_token),
       encrypted_access_token = EXCLUDED.encrypted_access_token,
       token_expires_at = EXCLUDED.token_expires_at,
       scope = EXCLUDED.scope,
       updated_at = NOW()`,
    [
      session.sessionId,
      session.userEmail,
      session.encryptedRefreshToken,
      session.encryptedAccessToken,
      session.tokenExpiresAt ? new Date(session.tokenExpiresAt) : null,
      session.scope,
    ]
  );
}

export async function deleteOAuthSession(sessionId: string): Promise<void> {
  const pool = getPgPool();
  if (!pool) {
    const store = loadLocalOAuthSessions();
    store.delete(sessionId);
    saveLocalOAuthSessions();
    return;
  }
  await ensurePgSchema(pool);
  await pool.query('DELETE FROM oauth_sessions WHERE session_id = $1', [
    sessionId,
  ]);
}

export async function getProcessedIdempotency(
  key: string
): Promise<unknown | null> {
  if (!key) return null;
  const pool = getPgPool();
  if (!pool) {
    return memoryIdempotency.get(key) ?? null;
  }
  await ensurePgSchema(pool);
  const res = await pool.query(
    'SELECT response_json FROM processed_idempotency_keys WHERE idempotency_key = $1',
    [key]
  );
  return res.rows.length > 0 ? res.rows[0].response_json : null;
}

export async function saveProcessedIdempotency(
  key: string,
  studentId: string,
  actionType: string,
  responseJson: unknown
): Promise<void> {
  if (!key) return;
  const pool = getPgPool();
  if (!pool) {
    memoryIdempotency.set(key, responseJson);
    return;
  }
  await ensurePgSchema(pool);
  await pool.query(
    `INSERT INTO processed_idempotency_keys (idempotency_key, student_id, action_type, response_json)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [key, studentId, actionType, JSON.stringify(responseJson)]
  );
}

export function appendActivityLog(
  db: AppDatabase,
  entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>
): ActivityLogEntry {
  const full: ActivityLogEntry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  db.activityLogs.unshift(full);
  if (db.activityLogs.length > 1000) {
    db.activityLogs = db.activityLogs.slice(0, 1000);
  }
  return full;
}

export function enqueueSyncItem(
  db: AppDatabase,
  item: Omit<SyncQueueItem, 'id' | 'queuedAt' | 'attempts'>
): void {
  const existingIdx = db.syncQueue.findIndex(
    (q) => q.studentId === item.studentId
  );
  const newItem: SyncQueueItem = {
    id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    ...item,
  };
  if (existingIdx >= 0) {
    db.syncQueue[existingIdx] = newItem;
  } else {
    db.syncQueue.push(newItem);
  }
}

export function clearSyncItemForStudent(db: AppDatabase, studentId: string): void {
  db.syncQueue = db.syncQueue.filter((q) => q.studentId !== studentId);
}

export function setSheetsConfig(
  db: AppDatabase,
  config: GoogleSheetsConfig | null
): void {
  db.sheetsConfig = config;
}

export function resolveSafeUploadPath(
  studentId: string,
  fileName: string
): string | null {
  if (!STUDENT_BY_ID[studentId]) return null;
  const sanitizedStudentDir = studentId.replace(/[^A-Za-z0-9_-]/g, '');
  const sanitizedFile = path.basename(fileName).replace(/[^A-Za-z0-9._-]/g, '_');
  const studentDir = path.resolve(UPLOADS_DIR, sanitizedStudentDir);
  const resolved = path.resolve(studentDir, sanitizedFile);

  if (
    !studentDir.startsWith(UPLOADS_DIR + path.sep) ||
    !resolved.startsWith(studentDir + path.sep)
  ) {
    return null;
  }
  return resolved;
}

export function savePhotoBufferToDisk(
  studentId: string,
  photoId: string,
  mimeType: string,
  buffer: Buffer
): { fileName: string; relativeUrl: string } {
  const ext =
    mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/webp'
        ? 'webp'
        : 'jpg';
  const storedFileName = `${photoId}.${ext}`;
  const targetPath = resolveSafeUploadPath(studentId, storedFileName);
  if (!targetPath) {
    throw new Error('Invalid student upload path');
  }
  try {
    ensureDirs();
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(targetPath, buffer);
  } catch {
    // On Vercel serverless, persistent photo storage lives in Google Drive
  }
  return {
    fileName: storedFileName,
    relativeUrl: `/api/uploads/${encodeURIComponent(studentId)}/${encodeURIComponent(storedFileName)}`,
  };
}

export function deletePhotoFromDisk(studentId: string, imageUrl: string): void {
  try {
    const fileName = path.basename(decodeURIComponent(imageUrl));
    const target = resolveSafeUploadPath(studentId, fileName);
    if (target && fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // Best-effort cleanup
  }
}

export function deleteAllStudentPhotosFromDisk(studentId: string): void {
  if (!STUDENT_BY_ID[studentId]) return;
  const sanitized = studentId.replace(/[^A-Za-z0-9_-]/g, '');
  const studentDir = path.resolve(UPLOADS_DIR, sanitized);
  try {
    if (
      studentDir.startsWith(UPLOADS_DIR + path.sep) &&
      fs.existsSync(studentDir)
    ) {
      fs.rmSync(studentDir, { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup
  }
}
