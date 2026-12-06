import type {
  ActivityLogEntry,
  GoogleSheetsConfig,
  OfflinePhotoRecord,
  OfflineQueueItem,
  StudentRecord,
  SyncConflictRecord,
} from '../types/grading.ts';

const DB_NAME = 'scan-esai-fisika-offline-db';
const DB_VERSION = 1;

const STORE_APP_STATE = 'app_state';
const STORE_OFFLINE_PHOTOS = 'offline_photos';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_SYNC_CONFLICTS = 'sync_conflicts';

export interface CachedAppStateSnapshot {
  key: 'snapshot';
  students: Record<string, StudentRecord>;
  activityLogs: ActivityLogEntry[];
  sheetsConfig: GoogleSheetsConfig | null;
  savedAt: string;
}

function openOfflineDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia pada browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_APP_STATE)) {
        db.createObjectStore(STORE_APP_STATE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_OFFLINE_PHOTOS)) {
        const photoStore = db.createObjectStore(STORE_OFFLINE_PHOTOS, {
          keyPath: 'localPhotoId',
        });
        photoStore.createIndex('studentId', 'studentId', { unique: false });
        photoStore.createIndex('uploadStatus', 'uploadStatus', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
        const queueStore = db.createObjectStore(STORE_SYNC_QUEUE, {
          keyPath: 'id',
        });
        queueStore.createIndex('studentId', 'studentId', { unique: false });
        queueStore.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_CONFLICTS)) {
        db.createObjectStore(STORE_SYNC_CONFLICTS, { keyPath: 'conflictId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Gagal membuka database IndexedDB.'));
  });
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openOfflineDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = executor(store);
    let result: T;
    req.onsuccess = () => {
      result = req.result;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error(`Transaksi IndexedDB (${storeName}) gagal.`));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error(`Transaksi IndexedDB (${storeName}) dibatalkan.`));
    };
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  return runTx<T[]>(storeName, 'readonly', (store) => store.getAll() as IDBRequest<T[]>);
}

export async function saveAppStateSnapshot(
  snapshot: Omit<CachedAppStateSnapshot, 'key' | 'savedAt'>
): Promise<void> {
  const record: CachedAppStateSnapshot = {
    key: 'snapshot',
    students: snapshot.students,
    activityLogs: snapshot.activityLogs,
    sheetsConfig: snapshot.sheetsConfig,
    savedAt: new Date().toISOString(),
  };
  await runTx(STORE_APP_STATE, 'readwrite', (store) => store.put(record));
}

export async function loadAppStateSnapshot(): Promise<CachedAppStateSnapshot | null> {
  try {
    const res = await runTx<CachedAppStateSnapshot | undefined>(
      STORE_APP_STATE,
      'readonly',
      (store) => store.get('snapshot') as IDBRequest<CachedAppStateSnapshot | undefined>
    );
    return res ?? null;
  } catch {
    return null;
  }
}

export async function putOfflinePhoto(photo: OfflinePhotoRecord): Promise<void> {
  await runTx(STORE_OFFLINE_PHOTOS, 'readwrite', (store) => store.put(photo));
}

export async function getOfflinePhoto(
  localPhotoId: string
): Promise<OfflinePhotoRecord | null> {
  const res = await runTx<OfflinePhotoRecord | undefined>(
    STORE_OFFLINE_PHOTOS,
    'readonly',
    (store) => store.get(localPhotoId) as IDBRequest<OfflinePhotoRecord | undefined>
  );
  return res ?? null;
}

export async function getAllOfflinePhotos(): Promise<OfflinePhotoRecord[]> {
  try {
    return await getAllFromStore<OfflinePhotoRecord>(STORE_OFFLINE_PHOTOS);
  } catch {
    return [];
  }
}

export async function getOfflinePhotosForStudent(
  studentId: string
): Promise<OfflinePhotoRecord[]> {
  const all = await getAllOfflinePhotos();
  return all.filter((p) => p.studentId === studentId);
}

export async function deleteOfflinePhoto(localPhotoId: string): Promise<void> {
  await runTx(STORE_OFFLINE_PHOTOS, 'readwrite', (store) =>
    store.delete(localPhotoId)
  );
}

export async function deleteOfflinePhotosForStudent(
  studentId: string
): Promise<void> {
  const photos = await getOfflinePhotosForStudent(studentId);
  for (const p of photos) {
    await deleteOfflinePhoto(p.localPhotoId);
  }
}

export async function putQueueItem(item: OfflineQueueItem): Promise<void> {
  await runTx(STORE_SYNC_QUEUE, 'readwrite', (store) => store.put(item));
}

export async function getAllQueueItems(): Promise<OfflineQueueItem[]> {
  try {
    const items = await getAllFromStore<OfflineQueueItem>(STORE_SYNC_QUEUE);
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function removeQueueItem(id: string): Promise<void> {
  await runTx(STORE_SYNC_QUEUE, 'readwrite', (store) => store.delete(id));
}

export async function removeQueueItemsForStudent(
  studentId: string,
  excludeTypes?: OfflineQueueItem['type'][]
): Promise<void> {
  const all = await getAllQueueItems();
  for (const item of all) {
    if (
      item.studentId === studentId &&
      (!excludeTypes || !excludeTypes.includes(item.type))
    ) {
      await removeQueueItem(item.id);
    }
  }
}

export async function putSyncConflict(
  conflict: SyncConflictRecord
): Promise<void> {
  await runTx(STORE_SYNC_CONFLICTS, 'readwrite', (store) => store.put(conflict));
}

export async function getAllSyncConflicts(): Promise<SyncConflictRecord[]> {
  try {
    return await getAllFromStore<SyncConflictRecord>(STORE_SYNC_CONFLICTS);
  } catch {
    return [];
  }
}

export async function deleteSyncConflict(conflictId: string): Promise<void> {
  await runTx(STORE_SYNC_CONFLICTS, 'readwrite', (store) =>
    store.delete(conflictId)
  );
}

export interface StorageQuotaStatus {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  percentUsed: number;
  lowStorageWarning: boolean;
  warningMessage?: string;
}

export async function checkDeviceStorageQuota(
  incomingBytes = 0
): Promise<StorageQuotaStatus> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      remainingBytes: 0,
      percentUsed: 0,
      lowStorageWarning: false,
    };
  }

  try {
    const est = await navigator.storage.estimate();
    const usage = est.usage ?? 0;
    const quota = est.quota ?? 0;
    const remaining = Math.max(0, quota - usage);
    const percentUsed = quota > 0 ? Math.round(((usage + incomingBytes) / quota) * 100) : 0;
    const low =
      quota > 0 && (percentUsed >= 85 || remaining - incomingBytes < 15 * 1024 * 1024);

    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      remainingBytes: remaining,
      percentUsed,
      lowStorageWarning: low,
      warningMessage: low
        ? `Kapasitas penyimpanan offline perangkat hampir penuh (${percentUsed}% terpakai). Segera hubungkan internet untuk menyinkronkan foto yang tertunda.`
        : undefined,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      remainingBytes: 0,
      percentUsed: 0,
      lowStorageWarning: false,
    };
  }
}
