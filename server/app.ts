import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { STUDENT_BY_ID } from '../src/data/students.ts';
import type {
  CloudHealthStatus,
  QuestionNumber,
} from '../src/types/grading.ts';
import {
  appendActivityLog,
  clearSyncItemForStudent,
  getDatabaseMode,
  getProcessedIdempotency,
  loadDatabase,
  resolveSafeUploadPath,
  saveDatabase,
  saveProcessedIdempotency,
  setSheetsConfig,
} from './db.ts';
import { getEnvReadinessFlags, getGeminiApiKey } from './env.ts';
import {
  extractHandwritingFromPhoto,
  gradeQuestionWithRubric,
} from './geminiGrader.ts';
import {
  deleteDriveFile,
  DRIVE_ROOT_FOLDER_NAME,
  initDriveResumableUpload,
  listDrivePhotos,
  uploadDriveResumableChunk,
  uploadPhotoToGoogleDriveResumable,
} from './googleDriveService.ts';
import {
  buildGoogleOAuthAuthorizeUrl,
  clearCookie,
  exchangeCodeAndCreateSession,
  getRequestBaseUrl,
  isServerOAuthConfigured,
  logoutOAuthSession,
  OAUTH_SESSION_COOKIE,
  OAUTH_STATE_COOKIE,
  parseCookies,
  resolveGoogleAuthForRequest,
  setSignedCookie,
  verifySameOriginCsrf,
} from './googleOAuth.ts';
import {
  createPhysicsSpreadsheet,
  ensureRequiredSheetsExist,
  listUserSpreadsheets,
  readSheetsSnapshot,
  syncAllSheetsData,
  syncSingleStudentToSheets,
} from './googleSheetsService.ts';
import {
  editStudentQuestionScore,
  processUploadedPhotoForStudent,
  removePhotoFromStudent,
  resetStudentRecord,
  resolveQuestionConflict,
} from './gradingService.ts';
import { verifySignedTokenValue } from './crypto.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

function parseQuestionNumber(raw: unknown): QuestionNumber | null {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return null;
}

function isAllowedGoogleUploadUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'www.googleapis.com' &&
      parsed.pathname.startsWith('/upload/drive/')
    );
  } catch {
    return false;
  }
}

async function tryAutoSyncStudent(
  studentId: string,
  accessToken: string | null
): Promise<{ synced: boolean; syncError?: string }> {
  const db = await loadDatabase();
  if (!db.sheetsConfig || !accessToken) {
    return { synced: false };
  }
  const record = db.students[studentId];
  if (!record) return { synced: false };

  try {
    await syncAllSheetsData(accessToken, db.sheetsConfig.spreadsheetId, db);
    const now = new Date().toISOString();
    record.sheetsSyncedAt = now;
    db.sheetsConfig.lastSyncedAt = now;
    clearSyncItemForStudent(db, studentId);
    db.syncQueue = [];
    await saveDatabase(db);
    return { synced: true };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    try {
      await syncSingleStudentToSheets(
        accessToken,
        db.sheetsConfig.spreadsheetId,
        record,
        db.activityLogs
      );
      const now = new Date().toISOString();
      record.sheetsSyncedAt = now;
      db.sheetsConfig.lastSyncedAt = now;
      clearSyncItemForStudent(db, studentId);
      await saveDatabase(db);
      return { synced: true };
    } catch {
      const qItem = db.syncQueue.find((q) => q.studentId === studentId);
      if (qItem) {
        qItem.attempts += 1;
        qItem.lastError = errMsg;
        await saveDatabase(db);
      }
      return { synced: false, syncError: errMsg };
    }
  }
}

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // CSRF check for mutating API routes when authenticated via cookie
  app.use('/api', (req, res, next) => {
    if (
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE'
    ) {
      if (!verifySameOriginCsrf(req)) {
        res.status(403).json({
          error: 'Permintaan lintas origin tidak diizinkan.',
        });
        return;
      }
    }
    next();
  });

  // 1. Health & Cloud Readiness Endpoint
  app.get('/api/health', async (req, res) => {
    try {
      const db = await loadDatabase();
      const auth = await resolveGoogleAuthForRequest(req);
      const envConfigured = getEnvReadinessFlags();
      const status: CloudHealthStatus = {
        serverOk: true,
        databaseMode: getDatabaseMode(),
        geminiConfigured: envConfigured.geminiApiKey,
        oauthServerConfigured: isServerOAuthConfigured(),
        googleConnected: Boolean(auth.accessToken),
        googleEmail: auth.email || db.sheetsConfig?.connectedEmail || null,
        authMode: auth.authMode,
        spreadsheetConfigured: Boolean(db.sheetsConfig?.spreadsheetId),
        spreadsheetId: db.sheetsConfig?.spreadsheetId ?? null,
        spreadsheetTitle: db.sheetsConfig?.spreadsheetTitle ?? null,
        spreadsheetUrl: db.sheetsConfig?.spreadsheetUrl ?? null,
        driveFolderName: DRIVE_ROOT_FOLDER_NAME,
        lastSyncedAt: db.sheetsConfig?.lastSyncedAt ?? null,
        envConfigured,
      };
      res.json(status);
    } catch (err: unknown) {
      res.status(500).json({
        serverOk: false,
        error: err instanceof Error ? err.message : 'Server health check gagal.',
      });
    }
  });

  // 2. Server-Side Google OAuth 2.0 Flow
  app.get('/api/auth/google', (req, res) => {
    if (!isServerOAuthConfigured()) {
      res.status(503).json({
        error:
          'Google OAuth 2.0 server belum dikonfigurasi (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diisi di Environment Variables).',
      });
      return;
    }
    const state = crypto.randomBytes(24).toString('hex');
    setSignedCookie(res, req, OAUTH_STATE_COOKIE, state, 600);
    const authorizeUrl = buildGoogleOAuthAuthorizeUrl(req, state);
    res.redirect(authorizeUrl);
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const baseUrl = getRequestBaseUrl(req);
    const { code, state, error } = req.query as {
      code?: string;
      state?: string;
      error?: string;
    };

    if (error) {
      clearCookie(res, req, OAUTH_STATE_COOKIE);
      res.redirect(
        `${baseUrl}/?menu=SETTINGS&oauth_error=${encodeURIComponent(
          error === 'access_denied'
            ? 'Otorisasi Google dibatalkan oleh pengguna.'
            : `OAuth error: ${error}`
        )}`
      );
      return;
    }

    const cookies = parseCookies(req);
    const expectedState = verifySignedTokenValue(cookies[OAUTH_STATE_COOKIE]);
    clearCookie(res, req, OAUTH_STATE_COOKIE);

    if (!state || !expectedState || state !== expectedState || !code) {
      res.redirect(
        `${baseUrl}/?menu=SETTINGS&oauth_error=${encodeURIComponent(
          'Validasi state OAuth tidak cocok atau kode tidak ditemukan. Silakan ulangi proses login.'
        )}`
      );
      return;
    }

    try {
      const { sessionId, email } = await exchangeCodeAndCreateSession(req, code);
      setSignedCookie(res, req, OAUTH_SESSION_COOKIE, sessionId, 60 * 60 * 24 * 30);

      const db = await loadDatabase();
      appendActivityLog(db, {
        action: 'AUTH_GOOGLE',
        studentId: '-',
        studentName: email,
        classCode: 'X-1',
        detail: `Akun Google ${email} berhasil terhubung melalui OAuth 2.0 server.`,
      });
      if (db.sheetsConfig) {
        db.sheetsConfig.connectedEmail = email;
      }
      await saveDatabase(db);

      res.redirect(`${baseUrl}/?menu=SETTINGS&oauth=success`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Gagal menyelesaikan autentikasi Google.';
      res.redirect(
        `${baseUrl}/?menu=SETTINGS&oauth_error=${encodeURIComponent(msg)}`
      );
    }
  });

  app.get('/api/auth/status', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    const db = await loadDatabase();
    res.json({
      oauthServerConfigured: isServerOAuthConfigured(),
      connected: Boolean(auth.accessToken),
      email: auth.email || db.sheetsConfig?.connectedEmail || null,
      authMode: auth.authMode,
      databaseMode: getDatabaseMode(),
    });
  });

  app.post('/api/auth/logout', async (req, res) => {
    await logoutOAuthSession(req);
    clearCookie(res, req, OAUTH_SESSION_COOKIE);
    res.json({ ok: true });
  });

  app.post('/api/auth/test', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    const db = await loadDatabase();
    const geminiOk = Boolean(getGeminiApiKey());

    if (!auth.accessToken) {
      res.json({
        googleConnected: false,
        sheetsOk: false,
        driveOk: false,
        geminiOk,
        message: 'Akun Google belum terhubung.',
      });
      return;
    }

    let driveOk = false;
    let sheetsOk = false;
    let detailError: string | undefined;

    try {
      await listDrivePhotos({ accessToken: auth.accessToken });
      driveOk = true;
    } catch (err: unknown) {
      detailError = err instanceof Error ? err.message : String(err);
    }

    if (db.sheetsConfig?.spreadsheetId) {
      try {
        await ensureRequiredSheetsExist(
          auth.accessToken,
          db.sheetsConfig.spreadsheetId
        );
        sheetsOk = true;
      } catch (err: unknown) {
        detailError = err instanceof Error ? err.message : String(err);
      }
    } else if (driveOk) {
      sheetsOk = true; // Google token valid; spreadsheet just needs to be created/selected
    }

    res.json({
      googleConnected: true,
      email: auth.email,
      driveOk,
      sheetsOk,
      geminiOk,
      spreadsheetConfigured: Boolean(db.sheetsConfig?.spreadsheetId),
      error: detailError,
    });
  });

  // 3. Database State & Uploads Serving
  app.get('/api/uploads/:studentId/:fileName', async (req, res) => {
    const { studentId, fileName } = req.params;
    const resolved = resolveSafeUploadPath(studentId, fileName);
    if (resolved && fs.existsSync(resolved)) {
      res.sendFile(resolved);
      return;
    }
    const db = await loadDatabase();
    const rec = db.students[studentId];
    const photo = rec?.photos.find(
      (p) => p.imageUrl.includes(fileName) || p.id === path.parse(fileName).name
    );
    if (photo?.driveFileId) {
      res.redirect(
        `https://drive.google.com/thumbnail?id=${encodeURIComponent(
          photo.driveFileId
        )}&sz=w1200`
      );
      return;
    }
    res.status(404).json({ error: 'File foto tidak ditemukan.' });
  });

  app.get('/api/state', async (_req, res) => {
    try {
      const db = await loadDatabase();
      res.json(db);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memuat database.',
      });
    }
  });

  // 4. Dedicated AI Endpoints (/api/ai/ocr & /api/ai/grade)
  app.post('/api/ai/ocr', async (req, res) => {
    const { fileName, mimeType, base64Data, photoId } = req.body as {
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
      photoId?: string;
    };
    if (!mimeType || !base64Data) {
      res.status(400).json({ error: 'Data gambar untuk OCR tidak lengkap.' });
      return;
    }
    const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
      res.status(400).json({ error: 'Format gambar harus JPG, PNG, atau WEBP.' });
      return;
    }
    const buffer = Buffer.from(
      base64Data.replace(/^data:[^;]+;base64,/, ''),
      'base64'
    );
    if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
      res.status(400).json({
        error: 'Ukuran payload gambar tidak valid atau melebihi batas 4 MB.',
      });
      return;
    }
    try {
      const result = await extractHandwritingFromPhoto(
        buffer,
        normalizedMime,
        photoId || `ocr_${Date.now()}`,
        path.basename(fileName || 'lembar_jawaban.jpg')
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Gagal menjalankan OCR Gemini.',
      });
    }
  });

  app.post('/api/ai/grade', async (req, res) => {
    const { questionNumber, ocrText, hasUnreadableFragment } = req.body as {
      questionNumber?: number;
      ocrText?: string;
      hasUnreadableFragment?: boolean;
    };
    const qNum = parseQuestionNumber(questionNumber);
    if (!qNum) {
      res.status(400).json({ error: 'Nomor soal harus antara 1 sampai 5.' });
      return;
    }
    try {
      const result = await gradeQuestionWithRubric(
        qNum,
        String(ocrText || ''),
        Boolean(hasUnreadableFragment)
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal melakukan penilaian rubrik Gemini.',
      });
    }
  });

  // 5. Dedicated Google Drive v3 Resumable & File Endpoints
  app.post('/api/drive/upload', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum terhubung ke akun Google.' });
      return;
    }

    const {
      mode = 'single',
      studentId,
      photoId,
      fileName,
      mimeType,
      totalBytes,
      resumableSessionUri,
      chunkBase64,
      startByte,
      endByte,
      ocrStatus = 'Menunggu',
      gradingStatus = 'Menunggu',
    } = req.body as {
      mode?: 'init' | 'chunk' | 'single';
      studentId?: string;
      photoId?: string;
      fileName?: string;
      mimeType?: string;
      totalBytes?: number;
      resumableSessionUri?: string;
      chunkBase64?: string;
      startByte?: number;
      endByte?: number;
      ocrStatus?: string;
      gradingStatus?: string;
    };

    try {
      if (mode === 'init') {
        if (!studentId || !STUDENT_BY_ID[studentId] || !photoId || !fileName || !mimeType) {
          res.status(400).json({ error: 'Parameter inisialisasi upload Drive tidak lengkap.' });
          return;
        }
        const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
        if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
          res.status(400).json({ error: 'Format gambar tidak didukung.' });
          return;
        }
        const student = STUDENT_BY_ID[studentId];
        const init = await initDriveResumableUpload({
          accessToken: auth.accessToken,
          fileName: path.basename(fileName),
          mimeType: normalizedMime,
          totalBytes: Number(totalBytes || 0),
          metadata: {
            studentId,
            studentName: student.name,
            classCode: student.classCode,
            photoId,
            uploadedAt: new Date().toISOString(),
            ocrStatus,
            gradingStatus,
          },
        });
        res.json(init);
        return;
      }

      if (mode === 'chunk') {
        if (
          !resumableSessionUri ||
          !isAllowedGoogleUploadUri(resumableSessionUri) ||
          !chunkBase64 ||
          typeof startByte !== 'number' ||
          typeof endByte !== 'number' ||
          typeof totalBytes !== 'number'
        ) {
          res.status(400).json({ error: 'Data chunk resumable upload tidak valid.' });
          return;
        }
        const chunkBuffer = Buffer.from(
          chunkBase64.replace(/^data:[^;]+;base64,/, ''),
          'base64'
        );
        const result = await uploadDriveResumableChunk({
          resumableSessionUri,
          chunkBuffer,
          startByte,
          endByte,
          totalBytes,
          mimeType: mimeType || 'image/jpeg',
        });
        res.json(result);
        return;
      }

      // Single-shot resumable upload
      if (!studentId || !STUDENT_BY_ID[studentId] || !fileName || !mimeType || !chunkBase64) {
        res.status(400).json({ error: 'Data upload Google Drive tidak lengkap.' });
        return;
      }
      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
      if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({ error: 'Format gambar tidak didukung.' });
        return;
      }
      const buffer = Buffer.from(
        chunkBase64.replace(/^data:[^;]+;base64,/, ''),
        'base64'
      );
      const student = STUDENT_BY_ID[studentId];
      const uploaded = await uploadPhotoToGoogleDriveResumable({
        accessToken: auth.accessToken,
        fileName: path.basename(fileName),
        mimeType: normalizedMime,
        buffer,
        studentId,
        studentName: student.name,
        classCode: student.classCode,
        photoId: photoId || `foto_${Date.now()}`,
        ocrStatus,
        gradingStatus,
      });
      res.json({ status: 'complete', file: uploaded });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mengunggah foto ke Google Drive.',
      });
    }
  });

  app.get('/api/drive/list', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum terhubung ke akun Google.' });
      return;
    }
    const { studentId, classCode } = req.query as {
      studentId?: string;
      classCode?: string;
    };
    try {
      const files = await listDrivePhotos({
        accessToken: auth.accessToken,
        studentId,
        classCode,
      });
      res.json({ files });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar foto dari Google Drive.',
      });
    }
  });

  const handleDriveDelete = async (req: express.Request, res: express.Response) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum terhubung ke akun Google.' });
      return;
    }
    const fileId =
      (req.body as { fileId?: string })?.fileId ||
      (req.query.fileId as string | undefined);
    if (!fileId) {
      res.status(400).json({ error: 'fileId Google Drive diperlukan.' });
      return;
    }
    try {
      await deleteDriveFile(auth.accessToken, fileId);
      res.json({ ok: true, fileId });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menghapus file dari Google Drive.',
      });
    }
  };
  app.delete('/api/drive/delete', handleDriveDelete);
  app.post('/api/drive/delete', handleDriveDelete);

  // 6. Student Photo Upload, Delete, Manual Edit, Conflict Resolution & Reset
  app.post('/api/students/:studentId/photos', async (req, res) => {
    const { studentId } = req.params;
    if (!STUDENT_BY_ID[studentId]) {
      res.status(404).json({ error: 'Murid tidak ditemukan di database.' });
      return;
    }

    const {
      fileName,
      mimeType,
      base64Data,
      photoId,
      idempotencyKey,
      driveFileId: providedDriveFileId,
      driveWebViewLink: providedDriveLink,
      driveFolderPath: providedDriveFolderPath,
    } = req.body as {
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
      photoId?: string;
      idempotencyKey?: string;
      driveFileId?: string;
      driveWebViewLink?: string;
      driveFolderPath?: string;
    };

    if (idempotencyKey) {
      const prev = await getProcessedIdempotency(idempotencyKey);
      if (prev) {
        res.json(prev);
        return;
      }
    }

    if (!fileName || !mimeType || !base64Data) {
      res.status(400).json({ error: 'Data foto tidak lengkap.' });
      return;
    }

    const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
      res.status(400).json({
        error: 'Format gambar harus JPG, PNG, atau WEBP.',
      });
      return;
    }

    const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
      res.status(400).json({
        error: 'Ukuran foto terkompresi tidak valid atau melebihi 4 MB.',
      });
      return;
    }

    const auth = await resolveGoogleAuthForRequest(req);
    const student = STUDENT_BY_ID[studentId];
    const effectivePhotoId =
      photoId || `foto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    let driveFileId = providedDriveFileId;
    let driveWebViewLink = providedDriveLink;
    let driveFolderPath = providedDriveFolderPath;

    if (!driveFileId && auth.accessToken) {
      try {
        const driveRes = await uploadPhotoToGoogleDriveResumable({
          accessToken: auth.accessToken,
          fileName: path.basename(fileName),
          mimeType: normalizedMime,
          buffer,
          studentId,
          studentName: student.name,
          classCode: student.classCode,
          photoId: effectivePhotoId,
        });
        driveFileId = driveRes.id;
        driveWebViewLink = driveRes.webViewLink;
        driveFolderPath = driveRes.folderPath;
      } catch {
        // Drive backup error will be retried via queue without blocking local grading
      }
    }

    try {
      const result = await processUploadedPhotoForStudent({
        studentId,
        photoId: effectivePhotoId,
        idempotencyKey,
        fileName: path.basename(fileName),
        mimeType: normalizedMime,
        imageBuffer: buffer,
        driveFileId,
        driveWebViewLink,
        driveFolderPath,
        accessToken: auth.accessToken,
      });

      const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
      const db = await loadDatabase();
      const responsePayload = {
        record: db.students[studentId],
        photo: result.photo,
        activityLogs: db.activityLogs,
        syncQueue: db.syncQueue,
        sheetsConfig: db.sheetsConfig,
        syncInfo,
      };
      if (idempotencyKey) {
        await saveProcessedIdempotency(
          idempotencyKey,
          studentId,
          'UPLOAD_PHOTO',
          responsePayload
        );
      }
      res.json(responsePayload);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Gagal memproses foto dengan Gemini AI.';
      const db = await loadDatabase();
      res
        .status(
          message.includes('Maksimal') || message.includes('Batas') ? 400 : 500
        )
        .json({
          error: message,
          record: db.students[studentId],
          activityLogs: db.activityLogs,
          syncQueue: db.syncQueue,
        });
    }
  });

  app.delete('/api/students/:studentId/photos/:photoId', async (req, res) => {
    const { studentId, photoId } = req.params;
    const auth = await resolveGoogleAuthForRequest(req);
    try {
      await removePhotoFromStudent(studentId, photoId, auth.accessToken);
      const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
      const db = await loadDatabase();
      res.json({
        record: db.students[studentId],
        activityLogs: db.activityLogs,
        syncQueue: db.syncQueue,
        sheetsConfig: db.sheetsConfig,
        syncInfo,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menghapus foto.',
      });
    }
  });

  app.patch('/api/students/:studentId/questions/:questionNumber', async (req, res) => {
    const { studentId, questionNumber } = req.params;
    const qNum = parseQuestionNumber(questionNumber);
    if (!qNum) {
      res.status(400).json({ error: 'Nomor soal harus 1 sampai 5.' });
      return;
    }

    const { newScore, note } = req.body as {
      newScore?: number;
      note?: string;
    };
    if (typeof newScore !== 'number' || !Number.isFinite(newScore)) {
      res.status(400).json({ error: 'Nilai baru harus berupa angka 0 sampai 8.' });
      return;
    }

    const auth = await resolveGoogleAuthForRequest(req);
    try {
      await editStudentQuestionScore({
        studentId,
        questionNumber: qNum,
        newScore,
        note,
      });
      const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
      const db = await loadDatabase();
      res.json({
        record: db.students[studentId],
        activityLogs: db.activityLogs,
        syncQueue: db.syncQueue,
        sheetsConfig: db.sheetsConfig,
        syncInfo,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Gagal menyimpan perubahan nilai.',
      });
    }
  });

  app.post(
    '/api/students/:studentId/questions/:questionNumber/resolve-conflict',
    async (req, res) => {
      const { studentId, questionNumber } = req.params;
      const qNum = parseQuestionNumber(questionNumber);
      if (!qNum) {
        res.status(400).json({ error: 'Nomor soal tidak valid.' });
        return;
      }
      const { chosenPhotoId } = req.body as { chosenPhotoId?: string };
      if (!chosenPhotoId) {
        res.status(400).json({ error: 'Pilihan foto tidak valid.' });
        return;
      }

      const auth = await resolveGoogleAuthForRequest(req);
      try {
        await resolveQuestionConflict({
          studentId,
          questionNumber: qNum,
          chosenPhotoId,
        });
        const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
        const db = await loadDatabase();
        res.json({
          record: db.students[studentId],
          activityLogs: db.activityLogs,
          syncQueue: db.syncQueue,
          sheetsConfig: db.sheetsConfig,
          syncInfo,
        });
      } catch (err: unknown) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Gagal menyelesaikan konflik jawaban.',
        });
      }
    }
  );

  const handleResetStudentRoute = async (
    req: express.Request,
    res: express.Response
  ) => {
    const studentId =
      req.params.studentId || (req.body as { studentId?: string })?.studentId;
    if (!studentId) {
      res.status(400).json({ error: 'studentId diperlukan untuk reset.' });
      return;
    }
    const auth = await resolveGoogleAuthForRequest(req);
    try {
      await resetStudentRecord(studentId, auth.accessToken);
      const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
      const db = await loadDatabase();
      res.json({
        record: db.students[studentId],
        activityLogs: db.activityLogs,
        syncQueue: db.syncQueue,
        sheetsConfig: db.sheetsConfig,
        syncInfo,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal mereset data murid.',
      });
    }
  };
  app.post('/api/students/:studentId/reset', handleResetStudentRoute);
  app.post('/api/student/reset', handleResetStudentRoute);

  // 7. Offline Queue Processing Endpoint with Idempotency & Version Conflict Detection
  app.post('/api/sync/process-queue', async (req, res) => {
    const {
      idempotencyKey,
      type,
      studentId,
      baseVersion,
      forceOverwrite,
      payload,
    } = req.body as {
      idempotencyKey?: string;
      type?: string;
      studentId?: string;
      baseVersion?: number;
      forceOverwrite?: boolean;
      payload?: Record<string, unknown>;
    };

    if (!idempotencyKey || !type || !studentId || !STUDENT_BY_ID[studentId]) {
      res.status(400).json({ error: 'Payload sinkronisasi antrean tidak valid.' });
      return;
    }

    const previous = await getProcessedIdempotency(idempotencyKey);
    if (previous) {
      res.json(previous);
      return;
    }

    const db = await loadDatabase();
    const serverRecord = db.students[studentId];
    const serverVersion = serverRecord.version ?? 1;

    if (
      !forceOverwrite &&
      typeof baseVersion === 'number' &&
      serverVersion > baseVersion &&
      type !== 'RESET_STUDENT'
    ) {
      res.status(409).json({
        conflict: true,
        error:
          'Konflik versi terdeteksi: data murid di server/Google Sheets telah berubah sejak perangkat ini offline.',
        serverRecord,
      });
      return;
    }

    const auth = await resolveGoogleAuthForRequest(req);
    try {
      if (type === 'EDIT_SCORE') {
        const qNum = parseQuestionNumber(payload?.questionNumber);
        const newScore = Number(payload?.newScore);
        if (!qNum || !Number.isFinite(newScore)) {
          res.status(400).json({ error: 'Data edit nilai offline tidak valid.' });
          return;
        }
        await editStudentQuestionScore({
          studentId,
          questionNumber: qNum,
          newScore,
          note: typeof payload?.note === 'string' ? payload.note : '',
        });
      } else if (type === 'RESOLVE_CONFLICT') {
        const qNum = parseQuestionNumber(payload?.questionNumber);
        const chosenPhotoId = String(payload?.chosenPhotoId || '');
        if (!qNum || !chosenPhotoId) {
          res.status(400).json({ error: 'Data penyelesaian konflik tidak valid.' });
          return;
        }
        await resolveQuestionConflict({
          studentId,
          questionNumber: qNum,
          chosenPhotoId,
        });
      } else if (type === 'DELETE_PHOTO') {
        const photoId = String(payload?.photoId || '');
        if (photoId) {
          try {
            await removePhotoFromStudent(studentId, photoId, auth.accessToken);
          } catch {
            // Photo may already be deleted idempotently
          }
        }
      } else if (type === 'RESET_STUDENT') {
        await resetStudentRecord(studentId, auth.accessToken);
      } else {
        res.status(400).json({ error: `Tipe aksi sinkronisasi tidak dikenal: ${type}` });
        return;
      }

      const syncInfo = await tryAutoSyncStudent(studentId, auth.accessToken);
      const updatedDb = await loadDatabase();
      const responsePayload = {
        record: updatedDb.students[studentId],
        activityLogs: updatedDb.activityLogs,
        syncQueue: updatedDb.syncQueue,
        sheetsConfig: updatedDb.sheetsConfig,
        syncInfo,
      };
      await saveProcessedIdempotency(
        idempotencyKey,
        studentId,
        type,
        responsePayload
      );
      res.json(responsePayload);
    } catch (err: unknown) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memproses antrean sinkronisasi offline.',
      });
    }
  });

  // 8. Google Sheets Endpoints (Supports both Server OAuth Cookie & Bearer Header)
  app.get('/api/sheets/read', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum terhubung dengan akun Google.' });
      return;
    }
    const db = await loadDatabase();
    const spreadsheetId =
      (req.query.spreadsheetId as string | undefined) ||
      db.sheetsConfig?.spreadsheetId;
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Spreadsheet belum dipilih.' });
      return;
    }
    try {
      const sheets = await readSheetsSnapshot(auth.accessToken, spreadsheetId);
      res.json({ spreadsheetId, sheets });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal membaca data dari Google Sheets.',
      });
    }
  });

  app.get('/api/sheets/list', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum login dengan akun Google.' });
      return;
    }
    try {
      const files = await listUserSpreadsheets(auth.accessToken);
      res.json({ files });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar spreadsheet dari Google Drive.',
      });
    }
  });

  app.post('/api/sheets/create', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum login dengan akun Google.' });
      return;
    }
    const { title, connectedEmail } = req.body as {
      title?: string;
      connectedEmail?: string;
    };

    try {
      const db = await loadDatabase();
      const config = await createPhysicsSpreadsheet(
        auth.accessToken,
        title || 'DAFTAR NILAI ESAI FISIKA KELAS X',
        db,
        connectedEmail || auth.email || undefined
      );
      setSheetsConfig(db, config);
      db.syncQueue = [];
      for (const s of Object.values(db.students)) {
        if (s.lastUpdatedAt) s.sheetsSyncedAt = config.lastSyncedAt ?? null;
      }
      appendActivityLog(db, {
        action: 'SINKRON_SHEETS',
        studentId: '-',
        studentName: 'Semua Kelas',
        classCode: 'X-1',
        detail: `Membuat dan menghubungkan spreadsheet "${config.spreadsheetTitle}".`,
      });
      await saveDatabase(db);
      res.json({
        sheetsConfig: db.sheetsConfig,
        syncQueue: db.syncQueue,
        activityLogs: db.activityLogs,
      });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal membuat spreadsheet di Google Sheets.',
      });
    }
  });

  app.post('/api/sheets/select', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum login dengan akun Google.' });
      return;
    }
    const { spreadsheetId, connectedEmail } = req.body as {
      spreadsheetId?: string;
      connectedEmail?: string;
    };
    if (!spreadsheetId) {
      res.status(400).json({ error: 'ID Spreadsheet tidak boleh kosong.' });
      return;
    }

    try {
      const db = await loadDatabase();
      const baseConfig = await ensureRequiredSheetsExist(
        auth.accessToken,
        spreadsheetId
      );
      await syncAllSheetsData(auth.accessToken, baseConfig.spreadsheetId, db);
      const now = new Date().toISOString();
      const fullConfig = {
        ...baseConfig,
        connectedEmail: connectedEmail || auth.email || undefined,
        lastSyncedAt: now,
      };
      setSheetsConfig(db, fullConfig);
      db.syncQueue = [];
      appendActivityLog(db, {
        action: 'SINKRON_SHEETS',
        studentId: '-',
        studentName: 'Semua Kelas',
        classCode: 'X-1',
        detail: `Menghubungkan & menyinkronkan spreadsheet "${fullConfig.spreadsheetTitle}".`,
      });
      await saveDatabase(db);
      res.json({
        sheetsConfig: db.sheetsConfig,
        syncQueue: db.syncQueue,
        activityLogs: db.activityLogs,
      });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menghubungkan spreadsheet yang dipilih.',
      });
    }
  });

  app.post('/api/sheets/sync', async (req, res) => {
    const auth = await resolveGoogleAuthForRequest(req);
    if (!auth.accessToken) {
      res.status(401).json({ error: 'Belum login dengan akun Google.' });
      return;
    }
    const db = await loadDatabase();
    if (!db.sheetsConfig) {
      res.status(400).json({ error: 'Belum ada spreadsheet yang dipilih.' });
      return;
    }

    try {
      await ensureRequiredSheetsExist(
        auth.accessToken,
        db.sheetsConfig.spreadsheetId
      );
      await syncAllSheetsData(
        auth.accessToken,
        db.sheetsConfig.spreadsheetId,
        db
      );
      const now = new Date().toISOString();
      db.sheetsConfig.lastSyncedAt = now;
      db.syncQueue = [];
      for (const s of Object.values(db.students)) {
        if (s.lastUpdatedAt) s.sheetsSyncedAt = now;
      }
      appendActivityLog(db, {
        action: 'SINKRON_SHEETS',
        studentId: '-',
        studentName: 'Semua Kelas',
        classCode: 'X-1',
        detail: `Sinkronisasi penuh berhasil ke "${db.sheetsConfig.spreadsheetTitle}".`,
      });
      await saveDatabase(db);
      res.json({
        sheetsConfig: db.sheetsConfig,
        syncQueue: db.syncQueue,
        activityLogs: db.activityLogs,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menyinkronkan ke Google Sheets.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/sheets/disconnect', async (_req, res) => {
    const db = await loadDatabase();
    setSheetsConfig(db, null);
    await saveDatabase(db);
    res.json({ sheetsConfig: null });
  });

  return app;
}
