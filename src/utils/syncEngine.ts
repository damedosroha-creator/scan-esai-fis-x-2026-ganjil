import type {
  ActivityLogEntry,
  GoogleSheetsConfig,
  OfflinePhotoRecord,
  OfflineQueueItem,
  StudentRecord,
  SyncConflictRecord,
  SyncPhaseStatus,
} from '../types/grading.ts';
import { getGoogleAccessToken } from './googleAuth.ts';
import { blobToBase64DataUrl } from './imageEnhance.ts';
import {
  deleteOfflinePhoto,
  deleteOfflinePhotosForStudent,
  getAllOfflinePhotos,
  getAllQueueItems,
  getAllSyncConflicts,
  getOfflinePhoto,
  putOfflinePhoto,
  putQueueItem,
  putSyncConflict,
  removeQueueItem,
} from './offlineDb.ts';

const DRIVE_CHUNK_SIZE = 768 * 1024; // 768 KiB (multiple of 256 KiB for Drive resumable upload, <1.1MB base64 for Vercel)

export interface QueueCountsSummary {
  pendingPhotosCount: number;
  pendingGradesCount: number;
  pendingOtherCount: number;
  totalPendingCount: number;
  conflictsCount: number;
  localPhotoCount: number;
}

export async function getQueueCountsSummary(): Promise<QueueCountsSummary> {
  const [queue, photos, conflicts] = await Promise.all([
    getAllQueueItems(),
    getAllOfflinePhotos(),
    getAllSyncConflicts(),
  ]);
  const activeQueue = queue.filter((q) => q.status !== 'CONFLICT');
  const pendingPhotosCount = activeQueue.filter(
    (q) => q.type === 'UPLOAD_AND_GRADE_PHOTO'
  ).length;
  const pendingGradesCount = activeQueue.filter(
    (q) => q.type === 'EDIT_SCORE' || q.type === 'RESOLVE_CONFLICT'
  ).length;
  const pendingOtherCount = activeQueue.filter(
    (q) => q.type === 'DELETE_PHOTO' || q.type === 'RESET_STUDENT'
  ).length;
  return {
    pendingPhotosCount,
    pendingGradesCount,
    pendingOtherCount,
    totalPendingCount: activeQueue.length,
    conflictsCount: conflicts.length,
    localPhotoCount: photos.length,
  };
}

export async function registerBackgroundSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    if (reg.sync) {
      await reg.sync.register('scan-esai-sync-queue');
    }
  } catch {
    // Fallback to online/visibility listeners when Background Sync is unsupported
  }
}

function buildHeaders(includeJson = true): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ScanEsaiFisika',
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  const bearer = getGoogleAccessToken();
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  return headers;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Uploads an IndexedDB photo blob to Google Drive via chunked resumable upload
 * so interrupted uploads can resume from `uploadedBytes` without creating duplicates.
 */
async function uploadPhotoToDriveResumableFromClient(
  photoRec: OfflinePhotoRecord
): Promise<{
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderPath?: string;
}> {
  if (photoRec.driveFileId) {
    return {
      driveFileId: photoRec.driveFileId,
      driveWebViewLink: photoRec.driveWebViewLink,
      driveFolderPath: photoRec.driveFolderPath,
    };
  }

  let current = photoRec;
  current.uploadStatus = 'UPLOAD_BERLANGSUNG';
  await putOfflinePhoto(current);

  if (!current.driveUploadSessionUri) {
    const initRes = await fetch('/api/drive/upload', {
      method: 'POST',
      headers: buildHeaders(true),
      body: JSON.stringify({
        mode: 'init',
        studentId: current.studentId,
        photoId: current.localPhotoId,
        fileName: current.fileName,
        mimeType: current.mimeType,
        totalBytes: current.sizeBytes,
        ocrStatus: 'Menunggu OCR',
        gradingStatus: 'Menunggu Penilaian',
      }),
    });

    if (initRes.status === 401) {
      // User not connected to Google yet; skip Drive backup cleanly
      return {};
    }
    if (!initRes.ok) {
      const errData = (await initRes.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(
        errData.error || 'Gagal memulai sesi resumable upload ke Google Drive.'
      );
    }

    const initData = (await initRes.json()) as {
      alreadyExists?: boolean;
      file?: { id: string; webViewLink: string };
      resumableSessionUri?: string;
      folderPath?: string;
    };

    if (initData.alreadyExists && initData.file) {
      current = {
        ...current,
        driveFileId: initData.file.id,
        driveWebViewLink: initData.file.webViewLink,
        driveFolderPath: initData.folderPath,
        uploadedBytes: current.sizeBytes,
        uploadStatus: 'SELESAI_DRIVE',
      };
      await putOfflinePhoto(current);
      return {
        driveFileId: current.driveFileId,
        driveWebViewLink: current.driveWebViewLink,
        driveFolderPath: current.driveFolderPath,
      };
    }

    current = {
      ...current,
      driveUploadSessionUri: initData.resumableSessionUri,
      driveFolderPath: initData.folderPath,
    };
    await putOfflinePhoto(current);
  }

  // Upload binary chunks sequentially from current.uploadedBytes
  let offset = current.uploadedBytes || 0;
  const totalBytes = current.blob.size;

  while (offset < totalBytes) {
    const endExclusive = Math.min(offset + DRIVE_CHUNK_SIZE, totalBytes);
    const slice = current.blob.slice(offset, endExclusive);
    const buf = await slice.arrayBuffer();
    const chunkBase64 = arrayBufferToBase64(buf);

    const chunkRes = await fetch('/api/drive/upload', {
      method: 'POST',
      headers: buildHeaders(true),
      body: JSON.stringify({
        mode: 'chunk',
        resumableSessionUri: current.driveUploadSessionUri,
        chunkBase64,
        startByte: offset,
        endByte: endExclusive - 1,
        totalBytes,
        mimeType: current.mimeType,
      }),
    });

    if (!chunkRes.ok) {
      const errData = (await chunkRes.json().catch(() => ({}))) as {
        error?: string;
      };
      // If resumable URI expired (404/410), clear it so next retry starts cleanly
      if (chunkRes.status === 404 || chunkRes.status === 410) {
        current = {
          ...current,
          driveUploadSessionUri: undefined,
          uploadedBytes: 0,
        };
        await putOfflinePhoto(current);
      }
      throw new Error(errData.error || 'Upload chunk ke Google Drive terganggu.');
    }

    const chunkData = (await chunkRes.json()) as {
      status: 'incomplete' | 'complete';
      nextByte?: number;
      file?: { id: string; webViewLink: string };
    };

    if (chunkData.status === 'complete' && chunkData.file) {
      current = {
        ...current,
        uploadedBytes: totalBytes,
        driveFileId: chunkData.file.id,
        driveWebViewLink: chunkData.file.webViewLink,
        uploadStatus: 'SELESAI_DRIVE',
      };
      await putOfflinePhoto(current);
      return {
        driveFileId: current.driveFileId,
        driveWebViewLink: current.driveWebViewLink,
        driveFolderPath: current.driveFolderPath,
      };
    }

    offset = chunkData.nextByte ?? endExclusive;
    current = {
      ...current,
      uploadedBytes: offset,
    };
    await putOfflinePhoto(current);
  }

  return {
    driveFileId: current.driveFileId,
    driveWebViewLink: current.driveWebViewLink,
    driveFolderPath: current.driveFolderPath,
  };
}

export interface SyncCycleCallbacks {
  onPhaseChange: (phase: SyncPhaseStatus) => void;
  onStudentUpdated: (record: StudentRecord) => void;
  onLogsUpdated: (logs: ActivityLogEntry[]) => void;
  onSheetsConfigUpdated: (cfg: GoogleSheetsConfig | null) => void;
  onConflictAdded: (conflict: SyncConflictRecord) => void;
  onQueueCountsChanged: (summary: QueueCountsSummary) => void;
  onSuccessBanner: (message: string) => void;
  onErrorBanner: (message: string) => void;
  getLocalStudentSnapshot: (studentId: string) => StudentRecord | undefined;
}

let syncInProgress = false;

export async function processOfflineSyncQueue(
  callbacks: SyncCycleCallbacks,
  options?: { ignoreBackoff?: boolean }
): Promise<{ processedCount: number; failedCount: number }> {
  if (syncInProgress) return { processedCount: 0, failedCount: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    callbacks.onPhaseChange('OFFLINE – TIDAK ADA INTERNET');
    return { processedCount: 0, failedCount: 0 };
  }

  const allItems = await getAllQueueItems();
  const now = Date.now();
  const readyItems = allItems.filter(
    (item) =>
      item.status !== 'CONFLICT' &&
      (options?.ignoreBackoff || item.nextRetryAt <= now)
  );

  if (readyItems.length === 0) {
    const summary = await getQueueCountsSummary();
    callbacks.onQueueCountsChanged(summary);
    callbacks.onPhaseChange(
      summary.totalPendingCount > 0
        ? 'MENUNGGU SINKRONISASI'
        : 'ONLINE – TERHUBUNG'
    );
    return { processedCount: 0, failedCount: 0 };
  }

  syncInProgress = true;
  let processedCount = 0;
  let failedCount = 0;

  try {
    for (const item of readyItems) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        callbacks.onPhaseChange('OFFLINE – TIDAK ADA INTERNET');
        break;
      }

      const workingItem: OfflineQueueItem = {
        ...item,
        status: 'IN_PROGRESS',
        updatedAt: new Date().toISOString(),
      };
      await putQueueItem(workingItem);

      try {
        if (item.type === 'UPLOAD_AND_GRADE_PHOTO') {
          const localPhotoId = String(item.payload.localPhotoId || '');
          const photoRec = await getOfflinePhoto(localPhotoId);
          if (!photoRec) {
            await removeQueueItem(item.id);
            continue;
          }

          callbacks.onPhaseChange('UPLOAD FOTO BERLANGSUNG');
          let driveResult: {
            driveFileId?: string;
            driveWebViewLink?: string;
            driveFolderPath?: string;
          } = {};
          try {
            driveResult = await uploadPhotoToDriveResumableFromClient(photoRec);
          } catch {
            // Continue to OCR even if Drive isn't connected yet; if online & connected it succeeded above
          }

          callbacks.onPhaseChange('SEDANG MEMPROSES OCR');
          const base64Data = await blobToBase64DataUrl(photoRec.blob);

          callbacks.onPhaseChange('SEDANG DINILAI AI');
          const res = await fetch(
            `/api/students/${encodeURIComponent(item.studentId)}/photos`,
            {
              method: 'POST',
              headers: buildHeaders(true),
              body: JSON.stringify({
                fileName: photoRec.fileName,
                mimeType: photoRec.mimeType,
                base64Data,
                photoId: photoRec.localPhotoId,
                idempotencyKey: item.idempotencyKey,
                driveFileId: driveResult.driveFileId,
                driveWebViewLink: driveResult.driveWebViewLink,
                driveFolderPath: driveResult.driveFolderPath,
              }),
            }
          );

          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Gagal memproses foto dari antrean.');
          }

          callbacks.onPhaseChange('MENYINKRONKAN GOOGLE SHEETS');
          if (data.record) callbacks.onStudentUpdated(data.record);
          if (data.activityLogs) callbacks.onLogsUpdated(data.activityLogs);
          if (data.sheetsConfig !== undefined)
            callbacks.onSheetsConfigUpdated(data.sheetsConfig);

          await removeQueueItem(item.id);
          await deleteOfflinePhoto(localPhotoId);
          processedCount += 1;
        } else {
          callbacks.onPhaseChange('MENYINKRONKAN GOOGLE SHEETS');
          const res = await fetch('/api/sync/process-queue', {
            method: 'POST',
            headers: buildHeaders(true),
            body: JSON.stringify({
              idempotencyKey: item.idempotencyKey,
              type: item.type,
              studentId: item.studentId,
              baseVersion: item.baseVersion,
              forceOverwrite: Boolean(item.payload.forceOverwrite),
              payload: item.payload,
            }),
          });

          const data = await res.json();

          if (res.status === 409 && data.conflict && data.serverRecord) {
            const localRec = callbacks.getLocalStudentSnapshot(item.studentId);
            const conflict: SyncConflictRecord = {
              conflictId: `conflict_${item.id}`,
              queueItemId: item.id,
              studentId: item.studentId,
              studentName:
                (data.serverRecord as StudentRecord).student?.name || item.studentId,
              classCode: item.classCode,
              localRecord: localRec ?? (data.serverRecord as StudentRecord),
              serverRecord: data.serverRecord as StudentRecord,
              localUpdatedAt: item.updatedAt,
              serverUpdatedAt:
                (data.serverRecord as StudentRecord).lastUpdatedAt ||
                new Date().toISOString(),
              createdAt: new Date().toISOString(),
            };
            await putSyncConflict(conflict);
            await putQueueItem({
              ...workingItem,
              status: 'CONFLICT',
              lastError: 'Konflik data dengan Google Sheets/server.',
            });
            callbacks.onConflictAdded(conflict);
            continue;
          }

          if (!res.ok) {
            throw new Error(data.error || 'Gagal menyinkronkan antrean.');
          }

          if (data.record) callbacks.onStudentUpdated(data.record);
          if (data.activityLogs) callbacks.onLogsUpdated(data.activityLogs);
          if (data.sheetsConfig !== undefined)
            callbacks.onSheetsConfigUpdated(data.sheetsConfig);

          if (item.type === 'RESET_STUDENT') {
            await deleteOfflinePhotosForStudent(item.studentId);
          }

          await removeQueueItem(item.id);
          processedCount += 1;
        }
      } catch (err: unknown) {
        failedCount += 1;
        const msg =
          err instanceof Error ? err.message : 'Gagal menyinkronkan item antrean.';
        const attempts = (item.attempts || 0) + 1;
        const backoffMs = Math.min(60_000, 2000 * Math.pow(2, attempts - 1));
        await putQueueItem({
          ...workingItem,
          status: 'FAILED',
          attempts,
          nextRetryAt: Date.now() + backoffMs,
          lastError: msg,
        });
        callbacks.onErrorBanner(msg);
      }

      const midSummary = await getQueueCountsSummary();
      callbacks.onQueueCountsChanged(midSummary);
    }

    const finalSummary = await getQueueCountsSummary();
    callbacks.onQueueCountsChanged(finalSummary);

    if (finalSummary.totalPendingCount === 0 && failedCount === 0) {
      callbacks.onPhaseChange('SEMUA DATA TERSINKRON');
      if (processedCount > 0) {
        callbacks.onSuccessBanner(
          'SEMUA DATA BERHASIL TERSINKRON KE GOOGLE DRIVE DAN GOOGLE SHEETS.'
        );
      }
    } else if (failedCount > 0) {
      callbacks.onPhaseChange('SINKRONISASI GAGAL – COBA LAGI');
    } else {
      callbacks.onPhaseChange('MENUNGGU SINKRONISASI');
    }

    return { processedCount, failedCount };
  } finally {
    syncInProgress = false;
  }
}
