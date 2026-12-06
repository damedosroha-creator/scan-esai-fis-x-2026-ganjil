import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  Menu,
  RefreshCw,
  Users,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ALL_STUDENTS, STUDENTS_BY_CLASS } from './data/students.ts';
import type {
  ActivityLogEntry,
  AppDatabase,
  ClassCode,
  CloudHealthStatus,
  GoogleSheetsConfig,
  OfflinePhotoRecord,
  OfflineQueueItem,
  PhotoSubmission,
  QuestionNumber,
  StudentRecord,
  SyncConflictRecord,
  SyncConnectionStatus,
  SyncPhaseStatus,
  SyncQueueItem,
} from './types/grading.ts';
import {
  getGoogleAccessToken,
  initGoogleAuth,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './utils/googleAuth.ts';
import type { PreparedExamPhoto } from './utils/imageEnhance.ts';
import {
  checkDeviceStorageQuota,
  deleteOfflinePhoto,
  deleteOfflinePhotosForStudent,
  deleteSyncConflict,
  getAllOfflinePhotos,
  getAllQueueItems,
  getAllSyncConflicts,
  loadAppStateSnapshot,
  putOfflinePhoto,
  putQueueItem,
  removeQueueItem,
  removeQueueItemsForStudent,
  saveAppStateSnapshot,
} from './utils/offlineDb.ts';
import {
  calculateScale100,
  calculateTotalPoints,
  clampQuestionScore,
  createEmptyStudentRecord,
  deriveStudentOverallStatus,
} from './utils/scoring.ts';
import {
  getQueueCountsSummary,
  processOfflineSyncQueue,
  registerBackgroundSync,
  type QueueCountsSummary,
} from './utils/syncEngine.ts';
import { DashboardView } from './components/DashboardView.tsx';
import { NarratorView } from './components/NarratorView.tsx';
import { PdfExportView } from './components/PdfExportView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { RubricReferenceModal } from './components/RubricReferenceModal.tsx';
import { ScannerOcrView } from './components/ScannerOcrView.tsx';
import { SheetsSettingsView } from './components/SheetsSettingsView.tsx';
import { StudentListView } from './components/StudentListView.tsx';
import { SyncConflictModal } from './components/SyncConflictModal.tsx';

type NavMenuKey =
  | 'DASHBOARD'
  | 'SCANNER'
  | 'ROSTER'
  | 'NARRATOR'
  | 'PDF'
  | 'SETTINGS';

const NAV_ITEMS: Array<{
  key: NavMenuKey;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'DASHBOARD', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'SCANNER', label: 'Scanner OCR', icon: Camera },
  { key: 'ROSTER', label: 'Daftar Murid & Nilai', icon: Users },
  { key: 'NARRATOR', label: 'Mode Narator', icon: Volume2 },
  { key: 'PDF', label: 'Download PDF', icon: FileDown },
  { key: 'SETTINGS', label: 'Google Sheets & Pengaturan', icon: FileSpreadsheet },
];

const EMPTY_QUEUE_SUMMARY: QueueCountsSummary = {
  pendingPhotosCount: 0,
  pendingGradesCount: 0,
  pendingOtherCount: 0,
  totalPendingCount: 0,
  conflictsCount: 0,
  localPhotoCount: 0,
};

function buildDefaultStudentsMap(): Record<string, StudentRecord> {
  const map: Record<string, StudentRecord> = {};
  for (const s of ALL_STUDENTS) {
    map[s.id] = createEmptyStudentRecord(s);
  }
  return map;
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('err_internet_disconnected')
    );
  }
  return false;
}

function buildAuthHeaders(includeJson = true): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ScanEsaiFisika',
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getGoogleAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export default function App() {
  const [activeMenu, setActiveMenu] = useState<NavMenuKey>('DASHBOARD');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [rubricOpen, setRubricOpen] = useState(false);

  const [selectedClass, setSelectedClass] = useState<ClassCode>('X-1');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    STUDENTS_BY_CLASS['X-1'][0].id
  );

  const [students, setStudents] = useState<Record<string, StudentRecord>>(() =>
    buildDefaultStudentsMap()
  );
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [syncQueue, setSyncQueue] = useState<SyncQueueItem[]>([]);
  const [sheetsConfig, setSheetsConfig] = useState<GoogleSheetsConfig | null>(
    null
  );

  const [initialLoading, setInitialLoading] = useState(true);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [cloudHealth, setCloudHealth] = useState<CloudHealthStatus | null>(
    null
  );

  // Auth & Cloud sync status
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);
  const [hasAccessToken, setHasAccessToken] = useState(false);
  const [syncStatus, setSyncStatus] =
    useState<SyncConnectionStatus>('BELUM_TERHUBUNG');
  const [syncPhase, setSyncPhase] = useState<SyncPhaseStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? 'OFFLINE – TIDAK ADA INTERNET'
      : 'ONLINE – TERHUBUNG'
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  // Offline Queue, Conflict & Banners
  const [queueSummary, setQueueSummary] =
    useState<QueueCountsSummary>(EMPTY_QUEUE_SUMMARY);
  const [conflicts, setConflicts] = useState<SyncConflictRecord[]>([]);
  const [activeConflict, setActiveConflict] =
    useState<SyncConflictRecord | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  // Refs for stable callbacks & objectURL tracking
  const studentsRef = useRef(students);
  studentsRef.current = students;
  const activityLogsRef = useRef(activityLogs);
  activityLogsRef.current = activityLogs;
  const sheetsConfigRef = useRef(sheetsConfig);
  sheetsConfigRef.current = sheetsConfig;
  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  const getOrCreatePhotoObjectUrl = useCallback(
    (photoRec: OfflinePhotoRecord): string => {
      const existing = objectUrlsRef.current.get(photoRec.localPhotoId);
      if (existing) return existing;
      const created = URL.createObjectURL(photoRec.blob);
      objectUrlsRef.current.set(photoRec.localPhotoId, created);
      return created;
    },
    []
  );

  const revokePhotoObjectUrl = useCallback((localPhotoId: string) => {
    const existing = objectUrlsRef.current.get(localPhotoId);
    if (existing) {
      URL.revokeObjectURL(existing);
      objectUrlsRef.current.delete(localPhotoId);
    }
  }, []);

  useEffect(() => {
    const map = objectUrlsRef.current;
    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url);
      }
      map.clear();
    };
  }, []);

  // Derived OAuth / session status (supports both Server OAuth Cookie and Bearer Fallback)
  const oauthServerConfigured = cloudHealth?.oauthServerConfigured ?? false;
  const hasGoogleSession = Boolean(
    hasAccessToken || cloudHealth?.googleConnected
  );
  const effectiveGoogleEmail =
    googleUserEmail || cloudHealth?.googleEmail || sheetsConfig?.connectedEmail || null;

  const refreshQueueSummary = useCallback(async () => {
    const [summary, allConflicts] = await Promise.all([
      getQueueCountsSummary(),
      getAllSyncConflicts(),
    ]);
    setQueueSummary(summary);
    setConflicts(allConflicts);
    return summary;
  }, []);

  /**
   * Merges cached/server student records with unsynced IndexedDB photos & queued edits
   * so offline photos and scores remain visible even after browser reload while offline.
   */
  const mergeWithOfflineOverlay = useCallback(
    async (
      baseStudents: Record<string, StudentRecord>
    ): Promise<Record<string, StudentRecord>> => {
      const [offlinePhotos, queuedItems] = await Promise.all([
        getAllOfflinePhotos(),
        getAllQueueItems(),
      ]);

      const merged: Record<string, StudentRecord> = { ...baseStudents };
      const pendingStudentIds = new Set<string>([
        ...offlinePhotos.map((p) => p.studentId),
        ...queuedItems.map((q) => q.studentId),
      ]);

      for (const studentId of pendingStudentIds) {
        const current = merged[studentId];
        if (!current) continue;

        const studentQueue = queuedItems.filter(
          (q) => q.studentId === studentId
        );
        const hasPendingReset = studentQueue.some(
          (q) => q.type === 'RESET_STUDENT'
        );

        let nextRecord: StudentRecord = hasPendingReset
          ? {
              ...createEmptyStudentRecord(current.student),
              version: current.version ?? 1,
              pendingResetOffline: true,
              pendingOfflineSync: true,
            }
          : {
              ...current,
              photos: [...current.photos],
              questions: { ...current.questions },
            };

        // Apply pending photo deletions
        const deletedIds = new Set(
          studentQueue
            .filter((q) => q.type === 'DELETE_PHOTO')
            .map((q) => String(q.payload.photoId || ''))
        );
        if (deletedIds.size > 0) {
          nextRecord.photos = nextRecord.photos.filter(
            (p) => !deletedIds.has(p.id)
          );
        }

        // Overlay local IndexedDB photos not yet on server
        const studentOfflinePhotos = offlinePhotos.filter(
          (p) => p.studentId === studentId
        );
        for (const pRec of studentOfflinePhotos) {
          const previewUrl = getOrCreatePhotoObjectUrl(pRec);
          const idx = nextRecord.photos.findIndex(
            (p) => p.id === pRec.localPhotoId
          );
          const pendingSubmission: PhotoSubmission = {
            id: pRec.localPhotoId,
            studentId,
            fileName: pRec.fileName,
            mimeType: pRec.mimeType,
            imageUrl: previewUrl,
            idempotencyKey: pRec.idempotencyKey,
            isOfflinePending: true,
            uploadedAt: pRec.capturedAt,
            status: 'Menunggu Koneksi',
            detectedQuestions: [],
            unreadable: false,
            ocrSummary: 'Tersimpan offline di perangkat — menunggu koneksi internet.',
            fragments: [],
          };
          if (idx >= 0) {
            nextRecord.photos[idx] = {
              ...nextRecord.photos[idx],
              imageUrl: previewUrl,
              status: 'Menunggu Koneksi',
              isOfflinePending: true,
            };
          } else {
            nextRecord.photos.push(pendingSubmission);
          }
        }

        // Overlay pending manual score edits
        for (const qItem of studentQueue) {
          if (qItem.type === 'EDIT_SCORE') {
            const qNum = Number(qItem.payload.questionNumber) as QuestionNumber;
            const newScore = Number(qItem.payload.newScore);
            const note = String(qItem.payload.note || '');
            if (qNum >= 1 && qNum <= 5 && Number.isFinite(newScore)) {
              const prevQ = nextRecord.questions[qNum];
              const clamped = clampQuestionScore(newScore);
              nextRecord.questions[qNum] = {
                ...prevQ,
                score: clamped,
                needsReview: false,
                indicator: 'HIJAU',
                manualEdit: {
                  timestamp: qItem.updatedAt,
                  previousAiScore: prevQ.aiScore ?? prevQ.score ?? 0,
                  previousScore: prevQ.score,
                  newScore: clamped,
                  note,
                },
              };
            }
          }
        }

        nextRecord.totalPoints = calculateTotalPoints(nextRecord.questions);
        nextRecord.grade100 = calculateScale100(nextRecord.totalPoints);
        nextRecord.status = deriveStudentOverallStatus(
          nextRecord.photos,
          nextRecord.questions
        );
        nextRecord.pendingOfflineSync = studentQueue.length > 0 || studentOfflinePhotos.length > 0;
        merged[studentId] = nextRecord;
      }

      return merged;
    },
    [getOrCreatePhotoObjectUrl]
  );

  const fetchCloudHealth = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
    try {
      const res = await fetch('/api/health', {
        headers: buildAuthHeaders(false),
      });
      if (!res.ok) return null;
      const health = (await res.json()) as CloudHealthStatus;
      setCloudHealth(health);
      return health;
    } catch {
      return null;
    }
  }, []);

  const hydrateState = useCallback(async () => {
    try {
      // 1. Immediately hydrate from IndexedDB cache so UI opens instantaneously even offline
      const cached = await loadAppStateSnapshot();
      if (cached) {
        const overlaidCached = await mergeWithOfflineOverlay(cached.students);
        setStudents(overlaidCached);
        setActivityLogs(cached.activityLogs ?? []);
        setSheetsConfig(cached.sheetsConfig ?? null);
        setInitialLoading(false);
      }

      const summary = await refreshQueueSummary();
      const quota = await checkDeviceStorageQuota();
      if (quota.lowStorageWarning && quota.warningMessage) {
        setStorageWarning(quota.warningMessage);
      }

      // 2. If online, synchronize fresh server state & cloud health
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const [stateRes, healthData] = await Promise.all([
          fetch('/api/state').catch(() => null),
          fetchCloudHealth(),
        ]);

        if (stateRes && stateRes.ok) {
          const data = (await stateRes.json()) as AppDatabase;
          const overlaid = await mergeWithOfflineOverlay(data.students);
          setStudents(overlaid);
          setActivityLogs(data.activityLogs ?? []);
          setSyncQueue(data.syncQueue ?? []);
          setSheetsConfig(data.sheetsConfig ?? null);
          await saveAppStateSnapshot({
            students: overlaid,
            activityLogs: data.activityLogs ?? [],
            sheetsConfig: data.sheetsConfig ?? null,
          });
        }

        if (healthData) {
          setSyncPhase(
            summary.totalPendingCount > 0
              ? 'MENUNGGU SINKRONISASI'
              : 'ONLINE – TERHUBUNG'
          );
        }
      } else {
        setSyncPhase('OFFLINE – TIDAK ADA INTERNET');
      }
    } finally {
      setInitialLoading(false);
    }
  }, [fetchCloudHealth, mergeWithOfflineOverlay, refreshQueueSummary]);

  const triggerSyncQueue = useCallback(
    async (ignoreBackoff = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncPhase('OFFLINE – TIDAK ADA INTERNET');
        return;
      }
      const res = await processOfflineSyncQueue(
        {
          onPhaseChange: (phase) => setSyncPhase(phase),
          onStudentUpdated: (record) => {
            // Revoke local preview URLs for synced photos
            for (const p of record.photos) {
              revokePhotoObjectUrl(p.id);
            }
            setStudents((prev) => {
              const next = { ...prev, [record.student.id]: record };
              void saveAppStateSnapshot({
                students: next,
                activityLogs: activityLogsRef.current,
                sheetsConfig: sheetsConfigRef.current,
              });
              return next;
            });
          },
          onLogsUpdated: (logs) => setActivityLogs(logs),
          onSheetsConfigUpdated: (cfg) => setSheetsConfig(cfg),
          onConflictAdded: (conflict) => {
            setConflicts((prev) => [
              ...prev.filter((c) => c.conflictId !== conflict.conflictId),
              conflict,
            ]);
            setActiveConflict(conflict);
          },
          onQueueCountsChanged: (summary) => setQueueSummary(summary),
          onSuccessBanner: (msg) =>
            setSyncBanner({ type: 'success', message: msg }),
          onErrorBanner: (msg) =>
            setSyncBanner({ type: 'error', message: msg }),
          getLocalStudentSnapshot: (studentId) =>
            studentsRef.current[studentId],
        },
        { ignoreBackoff }
      );

      await refreshQueueSummary();
      if (res.processedCount > 0) {
        await fetchCloudHealth();
      }
    },
    [fetchCloudHealth, refreshQueueSummary, revokePhotoObjectUrl]
  );

  // Initial startup + URL callback param handling (?menu=SETTINGS&oauth=success)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const menuParam = params.get('menu');
    const oauthResult = params.get('oauth');
    const oauthErr = params.get('oauth_error');
    if (menuParam === 'SETTINGS') {
      setActiveMenu('SETTINGS');
    }
    if (oauthResult === 'success') {
      setActiveMenu('SETTINGS');
      setSyncBanner({
        type: 'success',
        message:
          'Akun Google berhasil terhubung melalui OAuth 2.0 server. Siap menyinkronkan Google Sheets & Google Drive.',
      });
      window.history.replaceState({}, '', window.location.pathname);
    } else if (oauthErr) {
      setActiveMenu('SETTINGS');
      setSyncError(oauthErr);
      window.history.replaceState({}, '', window.location.pathname);
    }

    void hydrateState().then(async () => {
      const summary = await refreshQueueSummary();
      if (
        (typeof navigator === 'undefined' || navigator.onLine) &&
        summary.totalPendingCount > 0
      ) {
        void triggerSyncQueue(true);
      }
    });
  }, [hydrateState, refreshQueueSummary, triggerSyncQueue]);

  // Network, visibilitychange, and Service Worker Background Sync listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSyncPhase('ONLINE – TERHUBUNG');
      void fetchCloudHealth();
      void triggerSyncQueue(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncPhase('OFFLINE – TIDAK ADA INTERNET');
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void fetchCloudHealth();
        void refreshQueueSummary().then((summary) => {
          if (summary.totalPendingCount > 0) {
            void triggerSyncQueue(false);
          }
        });
      }
    };
    const handleSwSync = () => {
      if (navigator.onLine) {
        void triggerSyncQueue(true);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('scan-esai-sync-trigger', handleSwSync);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('scan-esai-sync-trigger', handleSwSync);
    };
  }, [fetchCloudHealth, refreshQueueSummary, triggerSyncQueue]);

  // Legacy/Fallback Firebase popup auth state listener
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setGoogleUserEmail(user.email ?? null);
        setHasAccessToken(Boolean(token));
      },
      () => {
        setGoogleUserEmail(null);
        setHasAccessToken(false);
      }
    );
    return () => unsubscribe();
  }, []);

  // Derive top-level Sheets sync connection status
  useEffect(() => {
    if (!sheetsConfig || !hasGoogleSession) {
      setSyncStatus('BELUM_TERHUBUNG');
      return;
    }
    if (syncQueue.length > 0 && syncError) {
      setSyncStatus('GAGAL_SINKRONISASI');
      return;
    }
    setSyncStatus('TERHUBUNG');
  }, [sheetsConfig, hasGoogleSession, syncQueue.length, syncError]);

  const handleSelectClass = (cls: ClassCode) => {
    setSelectedClass(cls);
    const first = STUDENTS_BY_CLASS[cls][0];
    if (first) {
      setSelectedStudentId(first.id);
    }
  };

  const applySyncResponseInfo = (data: {
    syncInfo?: { synced: boolean; syncError?: string };
    syncQueue?: SyncQueueItem[];
    sheetsConfig?: GoogleSheetsConfig | null;
  }) => {
    if (data.syncQueue) setSyncQueue(data.syncQueue);
    if (data.sheetsConfig !== undefined) setSheetsConfig(data.sheetsConfig);
    if (data.syncInfo?.syncError) {
      setSyncError(data.syncInfo.syncError);
      setSyncStatus('GAGAL_SINKRONISASI');
    } else if (data.syncInfo?.synced) {
      setSyncError(null);
      setSyncStatus('TERHUBUNG');
    }
  };

  const persistSnapshotNow = useCallback(
    async (
      nextStudents: Record<string, StudentRecord>,
      nextLogs = activityLogsRef.current,
      nextConfig = sheetsConfigRef.current
    ) => {
      await saveAppStateSnapshot({
        students: nextStudents,
        activityLogs: nextLogs,
        sheetsConfig: nextConfig,
      });
    },
    []
  );

  // 1. Photo Upload (Online immediate Gemini + Drive + Sheets, OR Offline IndexedDB Queue)
  const handleUploadPhoto = async (
    studentId: string,
    payload: PreparedExamPhoto
  ) => {
    const quota = await checkDeviceStorageQuota(payload.sizeBytes);
    if (quota.lowStorageWarning && quota.warningMessage) {
      setStorageWarning(quota.warningMessage);
    }

    const currentStudent = studentsRef.current[studentId];
    if (!currentStudent) {
      throw new Error('Identitas murid tidak ditemukan.');
    }
    if (currentStudent.photos.length >= 10) {
      throw new Error('Batas maksimal 10 foto untuk murid ini sudah tercapai.');
    }

    const localPhotoId = `foto_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    const idempotencyKey = `idem_photo_${localPhotoId}`;
    const nowIso = new Date().toISOString();

    const saveUploadOffline = async () => {
      const photoRec: OfflinePhotoRecord = {
        localPhotoId,
        idempotencyKey,
        studentId,
        classCode: currentStudent.student.classCode,
        fileName: payload.fileName,
        mimeType: payload.mimeType,
        sizeBytes: payload.sizeBytes,
        blob: payload.blob,
        capturedAt: nowIso,
        uploadStatus: 'MENUNGGU_KONEKSI',
        uploadedBytes: 0,
        totalBytes: payload.sizeBytes,
      };
      await putOfflinePhoto(photoRec);

      const queueItem: OfflineQueueItem = {
        id: `q_photo_${localPhotoId}`,
        idempotencyKey,
        type: 'UPLOAD_AND_GRADE_PHOTO',
        studentId,
        classCode: currentStudent.student.classCode,
        baseVersion: currentStudent.version ?? 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextRetryAt: 0,
        status: 'PENDING',
        payload: { localPhotoId },
      };
      await putQueueItem(queueItem);

      const previewUrl = getOrCreatePhotoObjectUrl(photoRec);
      const pendingPhoto: PhotoSubmission = {
        id: localPhotoId,
        studentId,
        fileName: payload.fileName,
        mimeType: payload.mimeType,
        imageUrl: previewUrl,
        idempotencyKey,
        isOfflinePending: true,
        uploadedAt: nowIso,
        status: 'Menunggu Koneksi',
        detectedQuestions: [],
        unreadable: false,
        ocrSummary: 'Tersimpan offline di perangkat — menunggu koneksi internet.',
        fragments: [],
      };

      const nextPhotos = [...currentStudent.photos, pendingPhoto];
      const nextRecord: StudentRecord = {
        ...currentStudent,
        photos: nextPhotos,
        status: deriveStudentOverallStatus(nextPhotos, currentStudent.questions),
        lastUpdatedAt: nowIso,
        pendingOfflineSync: true,
      };

      const nextStudents = { ...studentsRef.current, [studentId]: nextRecord };
      setStudents(nextStudents);
      await persistSnapshotNow(nextStudents);
      await refreshQueueSummary();
      setSyncPhase(
        navigator.onLine ? 'MENUNGGU SINKRONISASI' : 'OFFLINE – TIDAK ADA INTERNET'
      );
      setSyncBanner({
        type: 'info',
        message: `Foto "${payload.fileName}" untuk ${currentStudent.student.name} disimpan aman secara offline. OCR AI, Drive & Sheets akan diproses otomatis saat online.`,
      });
      await registerBackgroundSync();
    };

    if (!navigator.onLine) {
      await saveUploadOffline();
      return;
    }

    if (sheetsConfig && hasGoogleSession) {
      setSyncStatus('MENYINKRONKAN');
    }
    setSyncPhase('SEDANG MEMPROSES OCR');

    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/photos`,
        {
          method: 'POST',
          headers: buildAuthHeaders(true),
          body: JSON.stringify({
            fileName: payload.fileName,
            mimeType: payload.mimeType,
            base64Data: payload.base64Data,
            photoId: localPhotoId,
            idempotencyKey,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (data.record) {
          setStudents((prev) => ({ ...prev, [studentId]: data.record }));
        }
        throw new Error(data.error || 'Gagal memproses foto lembar jawaban.');
      }

      const nextStudents = { ...studentsRef.current, [studentId]: data.record };
      setStudents(nextStudents);
      const nextLogs = data.activityLogs ?? activityLogsRef.current;
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      applySyncResponseInfo(data);
      await persistSnapshotNow(
        nextStudents,
        nextLogs,
        data.sheetsConfig ?? sheetsConfigRef.current
      );
      setSyncPhase(
        queueSummary.totalPendingCount > 0
          ? 'MENUNGGU SINKRONISASI'
          : 'ONLINE – TERHUBUNG'
      );
    } catch (err: unknown) {
      if (isLikelyNetworkError(err)) {
        await saveUploadOffline();
        return;
      }
      setSyncPhase('ONLINE – TERHUBUNG');
      throw err;
    }
  };

  // 2. Delete Photo
  const handleDeletePhoto = async (studentId: string, photoId: string) => {
    const current = studentsRef.current[studentId];
    if (!current) return;
    const targetPhoto = current.photos.find((p) => p.id === photoId);
    const wasOfflineOnly = Boolean(targetPhoto?.isOfflinePending);

    // Clean up local IndexedDB blob + upload queue item if present
    await deleteOfflinePhoto(photoId);
    revokePhotoObjectUrl(photoId);
    const existingQueue = await getAllQueueItems();
    for (const q of existingQueue) {
      if (
        q.type === 'UPLOAD_AND_GRADE_PHOTO' &&
        q.payload.localPhotoId === photoId
      ) {
        await removeQueueItem(q.id);
      }
    }

    const applyLocalDelete = async (queueServerDelete: boolean) => {
      const nowIso = new Date().toISOString();
      if (queueServerDelete) {
        await putQueueItem({
          id: `q_del_${photoId}_${Date.now()}`,
          idempotencyKey: `idem_del_${studentId}_${photoId}`,
          type: 'DELETE_PHOTO',
          studentId,
          classCode: current.student.classCode,
          baseVersion: current.version ?? 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          attempts: 0,
          nextRetryAt: 0,
          status: 'PENDING',
          payload: { photoId },
        });
        await registerBackgroundSync();
      }

      const nextPhotos = current.photos.filter((p) => p.id !== photoId);
      const nextRec: StudentRecord = {
        ...current,
        photos: nextPhotos,
        status: deriveStudentOverallStatus(nextPhotos, current.questions),
        lastUpdatedAt: nowIso,
        pendingOfflineSync: queueServerDelete || current.pendingOfflineSync,
      };
      const nextStudents = { ...studentsRef.current, [studentId]: nextRec };
      setStudents(nextStudents);
      await persistSnapshotNow(nextStudents);
      await refreshQueueSummary();
    };

    if (wasOfflineOnly || !navigator.onLine) {
      await applyLocalDelete(!wasOfflineOnly);
      return;
    }

    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/photos/${encodeURIComponent(
          photoId
        )}`,
        {
          method: 'DELETE',
          headers: buildAuthHeaders(false),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menghapus foto.');
      }
      const nextStudents = { ...studentsRef.current, [studentId]: data.record };
      setStudents(nextStudents);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      applySyncResponseInfo(data);
      await persistSnapshotNow(
        nextStudents,
        data.activityLogs ?? activityLogsRef.current,
        data.sheetsConfig ?? sheetsConfigRef.current
      );
      await refreshQueueSummary();
    } catch (err: unknown) {
      if (isLikelyNetworkError(err)) {
        await applyLocalDelete(!wasOfflineOnly);
        return;
      }
      throw err;
    }
  };

  // 3. Edit Score (Online or Offline Queued)
  const handleEditScore = async (
    studentId: string,
    questionNumber: QuestionNumber,
    newScore: number,
    note: string
  ) => {
    const current = studentsRef.current[studentId];
    if (!current) return;

    const saveEditOffline = async () => {
      const nowIso = new Date().toISOString();
      const clamped = clampQuestionScore(newScore);
      const prevQ = current.questions[questionNumber];
      const editRec = {
        timestamp: nowIso,
        previousAiScore: prevQ.aiScore ?? prevQ.score ?? 0,
        previousScore: prevQ.score,
        newScore: clamped,
        note,
      };
      const nextQuestions = {
        ...current.questions,
        [questionNumber]: {
          ...prevQ,
          score: clamped,
          needsReview: false,
          indicator: 'HIJAU' as const,
          manualEdit: editRec,
          editHistory: [...(prevQ.editHistory ?? []), editRec],
        },
      };
      const totalPoints = calculateTotalPoints(nextQuestions);
      const grade100 = calculateScale100(totalPoints);
      const nextRec: StudentRecord = {
        ...current,
        questions: nextQuestions,
        totalPoints,
        grade100,
        status: deriveStudentOverallStatus(current.photos, nextQuestions),
        lastUpdatedAt: nowIso,
        pendingOfflineSync: true,
      };
      const nextStudents = { ...studentsRef.current, [studentId]: nextRec };
      setStudents(nextStudents);
      await putQueueItem({
        id: `q_edit_${studentId}_${questionNumber}_${Date.now()}`,
        idempotencyKey: `idem_edit_${studentId}_q${questionNumber}_${Date.now()}`,
        type: 'EDIT_SCORE',
        studentId,
        classCode: current.student.classCode,
        baseVersion: current.version ?? 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextRetryAt: 0,
        status: 'PENDING',
        payload: { questionNumber, newScore: clamped, note },
      });
      await persistSnapshotNow(nextStudents);
      await refreshQueueSummary();
      await registerBackgroundSync();
      setSyncPhase(
        navigator.onLine ? 'MENUNGGU SINKRONISASI' : 'OFFLINE – TIDAK ADA INTERNET'
      );
      setSyncBanner({
        type: 'info',
        message: `Perubahan nilai Soal ${questionNumber} untuk ${current.student.name} disimpan offline & akan disinkronkan saat koneksi kembali.`,
      });
    };

    if (!navigator.onLine) {
      await saveEditOffline();
      return;
    }

    if (sheetsConfig && hasGoogleSession) {
      setSyncStatus('MENYINKRONKAN');
    }

    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(
          studentId
        )}/questions/${questionNumber}`,
        {
          method: 'PATCH',
          headers: buildAuthHeaders(true),
          body: JSON.stringify({ newScore, note }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengubah nilai.');
      }
      const nextStudents = { ...studentsRef.current, [studentId]: data.record };
      setStudents(nextStudents);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      applySyncResponseInfo(data);
      await persistSnapshotNow(
        nextStudents,
        data.activityLogs ?? activityLogsRef.current,
        data.sheetsConfig ?? sheetsConfigRef.current
      );
    } catch (err: unknown) {
      if (isLikelyNetworkError(err)) {
        await saveEditOffline();
        return;
      }
      throw err;
    }
  };

  // 4. Resolve Handwriting Conflict
  const handleResolveConflict = async (
    studentId: string,
    questionNumber: QuestionNumber,
    chosenPhotoId: string
  ) => {
    const current = studentsRef.current[studentId];
    if (!current) return;

    const queueConflictOffline = async () => {
      const nowIso = new Date().toISOString();
      await putQueueItem({
        id: `q_conf_${studentId}_${questionNumber}_${Date.now()}`,
        idempotencyKey: `idem_conf_${studentId}_q${questionNumber}_${Date.now()}`,
        type: 'RESOLVE_CONFLICT',
        studentId,
        classCode: current.student.classCode,
        baseVersion: current.version ?? 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextRetryAt: 0,
        status: 'PENDING',
        payload: { questionNumber, chosenPhotoId },
      });
      await refreshQueueSummary();
      await registerBackgroundSync();
      setSyncBanner({
        type: 'info',
        message: 'Pilihan konflik disimpan ke antrean sinkronisasi offline.',
      });
    };

    if (!navigator.onLine) {
      await queueConflictOffline();
      return;
    }

    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(
          studentId
        )}/questions/${questionNumber}/resolve-conflict`,
        {
          method: 'POST',
          headers: buildAuthHeaders(true),
          body: JSON.stringify({ chosenPhotoId }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyelesaikan konflik.');
      }
      const nextStudents = { ...studentsRef.current, [studentId]: data.record };
      setStudents(nextStudents);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      applySyncResponseInfo(data);
      await persistSnapshotNow(
        nextStudents,
        data.activityLogs ?? activityLogsRef.current,
        data.sheetsConfig ?? sheetsConfigRef.current
      );
    } catch (err: unknown) {
      if (isLikelyNetworkError(err)) {
        await queueConflictOffline();
        return;
      }
      throw err;
    }
  };

  // 5. Reset Student (Server + Drive + Sheets OR Offline Marked Reset Queue)
  const handleResetStudent = async (studentId: string) => {
    const current = studentsRef.current[studentId];
    if (!current) return;

    for (const p of current.photos) {
      revokePhotoObjectUrl(p.id);
    }
    await deleteOfflinePhotosForStudent(studentId);
    await removeQueueItemsForStudent(studentId);

    const queueResetOffline = async () => {
      const nowIso = new Date().toISOString();
      const emptyRec: StudentRecord = {
        ...createEmptyStudentRecord(current.student),
        version: current.version ?? 1,
        pendingResetOffline: true,
        pendingOfflineSync: true,
      };
      const nextStudents = { ...studentsRef.current, [studentId]: emptyRec };
      setStudents(nextStudents);
      await putQueueItem({
        id: `q_reset_${studentId}_${Date.now()}`,
        idempotencyKey: `idem_reset_${studentId}_${Date.now()}`,
        type: 'RESET_STUDENT',
        studentId,
        classCode: current.student.classCode,
        baseVersion: current.version ?? 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextRetryAt: 0,
        status: 'PENDING',
        payload: {},
      });
      await persistSnapshotNow(nextStudents);
      await refreshQueueSummary();
      await registerBackgroundSync();
      setSyncBanner({
        type: 'info',
        message: `Data lokal ${current.student.name} direset. Penghapusan file Google Drive & pembaruan Google Sheets akan diproses otomatis saat online.`,
      });
    };

    if (!navigator.onLine) {
      await queueResetOffline();
      return;
    }

    if (sheetsConfig && hasGoogleSession) {
      setSyncStatus('MENYINKRONKAN');
    }

    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/reset`,
        {
          method: 'POST',
          headers: buildAuthHeaders(false),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mereset data murid.');
      }
      const nextStudents = { ...studentsRef.current, [studentId]: data.record };
      setStudents(nextStudents);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      applySyncResponseInfo(data);
      await persistSnapshotNow(
        nextStudents,
        data.activityLogs ?? activityLogsRef.current,
        data.sheetsConfig ?? sheetsConfigRef.current
      );
      await refreshQueueSummary();
    } catch (err: unknown) {
      if (isLikelyNetworkError(err)) {
        await queueResetOffline();
        return;
      }
      throw err;
    }
  };

  // Sync Conflict Resolution Modal Handlers
  const handleChooseLocalConflict = async (conflict: SyncConflictRecord) => {
    setConflictBusy(true);
    try {
      const queue = await getAllQueueItems();
      const target = queue.find((q) => q.id === conflict.queueItemId);
      if (target) {
        await putQueueItem({
          ...target,
          status: 'PENDING',
          nextRetryAt: 0,
          payload: { ...target.payload, forceOverwrite: true },
        });
      }
      await deleteSyncConflict(conflict.conflictId);
      setActiveConflict(null);
      await refreshQueueSummary();
      await triggerSyncQueue(true);
    } finally {
      setConflictBusy(false);
    }
  };

  const handleChooseServerConflict = async (conflict: SyncConflictRecord) => {
    setConflictBusy(true);
    try {
      await removeQueueItem(conflict.queueItemId);
      await deleteSyncConflict(conflict.conflictId);
      const nextStudents = {
        ...studentsRef.current,
        [conflict.studentId]: conflict.serverRecord,
      };
      setStudents(nextStudents);
      await persistSnapshotNow(nextStudents);
      setActiveConflict(null);
      await refreshQueueSummary();
    } finally {
      setConflictBusy(false);
    }
  };

  // Google Workspace Auth & Sheets Actions
  const handleSignInGoogle = async () => {
    setSyncError(null);
    if (oauthServerConfigured) {
      window.location.assign('/api/auth/google');
      return;
    }
    try {
      const result = await signInWithGoogleWorkspace();
      if (result.cancelled) {
        setSyncError(result.reason);
        return;
      }
      setGoogleUserEmail(result.user.email ?? null);
      setHasAccessToken(true);
      if (sheetsConfig) {
        setSyncStatus('MENYINKRONKAN');
        try {
          await handleManualSyncNow();
        } catch (err: unknown) {
          setSyncError(
            err instanceof Error
              ? err.message
              : 'Gagal sinkronisasi otomatis.'
          );
          setSyncStatus('GAGAL_SINKRONISASI');
        }
      }
    } catch (err: unknown) {
      setSyncError(
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan akun Google. Silakan coba kembali.'
      );
    }
  };

  const handleSignOutGoogle = async () => {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: buildAuthHeaders(false),
    }).catch(() => null);
    await signOutGoogleWorkspace().catch(() => null);
    setGoogleUserEmail(null);
    setHasAccessToken(false);
    setSyncStatus('BELUM_TERHUBUNG');
    await fetchCloudHealth();
  };

  const handleTestConnection = async () => {
    const res = await fetch('/api/auth/test', {
      method: 'POST',
      headers: buildAuthHeaders(false),
    });
    const data = await res.json();
    await fetchCloudHealth();
    return data;
  };

  const handleCreateSpreadsheet = async (title: string) => {
    if (!hasGoogleSession) {
      throw new Error('Silakan hubungkan akun Google terlebih dahulu.');
    }
    setSyncStatus('MENYINKRONKAN');
    const res = await fetch('/api/sheets/create', {
      method: 'POST',
      headers: buildAuthHeaders(true),
      body: JSON.stringify({ title, connectedEmail: effectiveGoogleEmail }),
    });
    const data = await res.json();
    if (!res.ok) {
      setSyncStatus('GAGAL_SINKRONISASI');
      setSyncError(data.error || 'Gagal membuat spreadsheet.');
      throw new Error(data.error || 'Gagal membuat spreadsheet.');
    }
    setSheetsConfig(data.sheetsConfig);
    setSyncQueue(data.syncQueue ?? []);
    if (data.activityLogs) setActivityLogs(data.activityLogs);
    setSyncError(null);
    setSyncStatus('TERHUBUNG');
    await persistSnapshotNow(
      studentsRef.current,
      data.activityLogs ?? activityLogsRef.current,
      data.sheetsConfig
    );
    await fetchCloudHealth();
  };

  const handleListSpreadsheets = async () => {
    if (!hasGoogleSession) {
      throw new Error('Silakan hubungkan akun Google terlebih dahulu.');
    }
    const res = await fetch('/api/sheets/list', {
      headers: buildAuthHeaders(false),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat spreadsheet.');
    return data.files ?? [];
  };

  const handleSelectSpreadsheet = async (spreadsheetId: string) => {
    if (!hasGoogleSession) {
      throw new Error('Silakan hubungkan akun Google terlebih dahulu.');
    }
    setSyncStatus('MENYINKRONKAN');
    const res = await fetch('/api/sheets/select', {
      method: 'POST',
      headers: buildAuthHeaders(true),
      body: JSON.stringify({
        spreadsheetId,
        connectedEmail: effectiveGoogleEmail,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setSyncStatus('GAGAL_SINKRONISASI');
      setSyncError(data.error || 'Gagal menghubungkan spreadsheet.');
      throw new Error(data.error || 'Gagal menghubungkan spreadsheet.');
    }
    setSheetsConfig(data.sheetsConfig);
    setSyncQueue(data.syncQueue ?? []);
    if (data.activityLogs) setActivityLogs(data.activityLogs);
    setSyncError(null);
    setSyncStatus('TERHUBUNG');
    await persistSnapshotNow(
      studentsRef.current,
      data.activityLogs ?? activityLogsRef.current,
      data.sheetsConfig
    );
    await fetchCloudHealth();
  };

  const handleManualSyncNow = async () => {
    if (!hasGoogleSession) {
      throw new Error('Silakan hubungkan akun Google terlebih dahulu.');
    }
    if (queueSummary.totalPendingCount > 0) {
      await triggerSyncQueue(true);
    }
    if (!sheetsConfigRef.current) return;

    setSyncStatus('MENYINKRONKAN');
    setSyncPhase('MENYINKRONKAN GOOGLE SHEETS');
    const res = await fetch('/api/sheets/sync', {
      method: 'POST',
      headers: buildAuthHeaders(false),
    });
    const data = await res.json();
    if (!res.ok) {
      setSyncStatus('GAGAL_SINKRONISASI');
      setSyncPhase('SINKRONISASI GAGAL – COBA LAGI');
      setSyncError(data.error || 'Gagal menyinkronkan ke Google Sheets.');
      throw new Error(data.error || 'Gagal menyinkronkan ke Google Sheets.');
    }
    setSheetsConfig(data.sheetsConfig);
    setSyncQueue(data.syncQueue ?? []);
    if (data.activityLogs) setActivityLogs(data.activityLogs);
    setSyncError(null);
    setSyncStatus('TERHUBUNG');
    setSyncPhase('SEMUA DATA TERSINKRON');
    await persistSnapshotNow(
      studentsRef.current,
      data.activityLogs ?? activityLogsRef.current,
      data.sheetsConfig
    );
    await fetchCloudHealth();
  };

  const handleDisconnectSpreadsheet = async () => {
    await fetch('/api/sheets/disconnect', {
      method: 'POST',
      headers: buildAuthHeaders(false),
    });
    setSheetsConfig(null);
    setSyncStatus('BELUM_TERHUBUNG');
    setSyncError(null);
    await persistSnapshotNow(
      studentsRef.current,
      activityLogsRef.current,
      null
    );
    await fetchCloudHealth();
  };

  const activeMenuTitle = useMemo(() => {
    return NAV_ITEMS.find((item) => item.key === activeMenu)?.label ?? 'Dashboard';
  }, [activeMenu]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-72 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F274D] text-white">
        <div className="border-b border-white/10 px-6 py-5">
          <p className="text-sm font-bold tracking-wide text-white">
            SCAN-ESAI FISIKA KELAS X
          </p>
          <p className="mt-1 text-xs text-blue-200">
            AI Smart Grading &amp; Score Recorder
          </p>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Menu Utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeMenu === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveMenu(item.key)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-white text-[#0F274D]'
                    : 'text-blue-100 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4 space-y-2.5">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={() => setRubricOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/25 px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Soal &amp; Pedoman Penskoran
          </button>
          <p className="text-center text-xs text-blue-200/80">
            164 Murid · Kelas X-1 s.d. X-4
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-72 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-sm font-bold text-[#0F274D] truncate">
              {activeMenuTitle}
            </span>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            <div className="hidden sm:block lg:hidden">
              <PWAInstallButton variant="header" />
            </div>

            <button
              type="button"
              onClick={() => setRubricOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F274D] hover:underline whitespace-nowrap"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Pedoman Rubrik
            </button>

            {/* Online / Offline / Pending Queue Indicator */}
            {!isOnline ? (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 whitespace-nowrap"
              >
                <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                MODE OFFLINE
                {queueSummary.totalPendingCount > 0
                  ? ` (${queueSummary.totalPendingCount})`
                  : ''}
              </span>
            ) : queueSummary.totalPendingCount > 0 ? (
              <button
                type="button"
                onClick={() => void triggerSyncQueue(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-bold text-[#0F274D] hover:bg-blue-100 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${
                    syncPhase !== 'MENUNGGU SINKRONISASI' &&
                    syncPhase !== 'SINKRONISASI GAGAL – COBA LAGI'
                      ? 'animate-spin'
                      : ''
                  }`}
                  aria-hidden="true"
                />
                {syncPhase === 'MENUNGGU SINKRONISASI'
                  ? `${queueSummary.totalPendingCount} MENUNGGU SINKRONISASI`
                  : syncPhase}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ONLINE
              </span>
            )}

            <button
              type="button"
              onClick={() => setActiveMenu('SETTINGS')}
              className={`hidden md:inline text-xs font-semibold whitespace-nowrap ${
                syncStatus === 'TERHUBUNG'
                  ? 'text-emerald-700'
                  : syncStatus === 'MENYINKRONKAN'
                    ? 'text-blue-800'
                    : syncStatus === 'GAGAL_SINKRONISASI'
                      ? 'text-red-700'
                      : 'text-slate-600'
              }`}
            >
              Sheets:{' '}
              {syncStatus === 'TERHUBUNG'
                ? 'Terhubung'
                : syncStatus === 'MENYINKRONKAN'
                  ? 'Menyinkronkan...'
                  : syncStatus === 'GAGAL_SINKRONISASI'
                    ? 'Gagal Sinkronisasi'
                    : 'Belum Terhubung'}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Menu Navigasi Mobile"
          >
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-[#0F274D] text-white">
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                <span className="text-sm font-bold">
                  SCAN-ESAI FISIKA KELAS X
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="rounded-lg p-1 text-blue-200 hover:text-white"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-3">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeMenu === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setActiveMenu(item.key);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-semibold ${
                        isActive
                          ? 'bg-white text-[#0F274D]'
                          : 'text-blue-100 hover:bg-white/10'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="border-t border-white/10 p-4 space-y-2.5">
                <PWAInstallButton variant="sidebar" />
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setRubricOpen(true);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/25 px-3 py-2 text-xs font-semibold text-white"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  Soal &amp; Pedoman Penskoran
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto space-y-4">
          {/* Global Sync / Conflict / Storage Quota Banners */}
          {conflicts.length > 0 && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <span>
                  Terdapat {conflicts.length} konflik versi sinkronisasi antara perangkat ini dan Google Sheets/Server.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveConflict(conflicts[0])}
                className="rounded-lg bg-[#0F274D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163669]"
              >
                Selesaikan Konflik Sekarang
              </button>
            </div>
          )}

          {storageWarning && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <span>{storageWarning}</span>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                aria-label="Tutup peringatan penyimpanan"
                className="text-amber-800 hover:text-amber-950"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {syncBanner && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
                syncBanner.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : syncBanner.type === 'error'
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-blue-200 bg-blue-50 text-[#0F274D]'
              }`}
            >
              <div className="flex items-center gap-2">
                {syncBanner.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                ) : syncBanner.type === 'error' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-700" />
                ) : (
                  <RefreshCw className="h-4 w-4 shrink-0 text-[#0F274D]" />
                )}
                <span>{syncBanner.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncBanner(null)}
                aria-label="Tutup notifikasi"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {initialLoading ? (
            <div className="flex items-center justify-center py-20 text-sm font-semibold text-slate-600 gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-[#0F274D]" />
              Memuat database murid dan hasil koreksi...
            </div>
          ) : (
            <>
              {activeMenu === 'DASHBOARD' && (
                <DashboardView
                  students={students}
                  activityLogs={activityLogs}
                  sheetsConfig={sheetsConfig}
                  syncStatus={syncStatus}
                  syncPhase={syncPhase}
                  isOnline={isOnline}
                  queueSummary={queueSummary}
                  cloudHealth={cloudHealth}
                  onSyncPendingNow={() => void triggerSyncQueue(true)}
                  onNavigateToScanner={(cls, sId) => {
                    setSelectedClass(cls);
                    setSelectedStudentId(
                      sId ?? STUDENTS_BY_CLASS[cls][0].id
                    );
                    setActiveMenu('SCANNER');
                  }}
                  onNavigateToRoster={(cls) => {
                    setSelectedClass(cls);
                    setActiveMenu('ROSTER');
                  }}
                  onNavigateToSettings={() => setActiveMenu('SETTINGS')}
                />
              )}

              {activeMenu === 'SCANNER' && (
                <ScannerOcrView
                  students={students}
                  selectedClass={selectedClass}
                  selectedStudentId={selectedStudentId}
                  isOnline={isOnline}
                  onSelectClass={handleSelectClass}
                  onSelectStudent={setSelectedStudentId}
                  onUploadPhoto={handleUploadPhoto}
                  onDeletePhoto={handleDeletePhoto}
                  onEditScore={handleEditScore}
                  onResolveConflict={handleResolveConflict}
                  onResetStudent={handleResetStudent}
                />
              )}

              {activeMenu === 'ROSTER' && (
                <StudentListView
                  students={students}
                  selectedClass={selectedClass}
                  onSelectClass={handleSelectClass}
                  onOpenStudentInScanner={(cls, sId) => {
                    setSelectedClass(cls);
                    setSelectedStudentId(sId);
                    setActiveMenu('SCANNER');
                  }}
                  onResetStudent={handleResetStudent}
                />
              )}

              {activeMenu === 'NARRATOR' && (
                <NarratorView
                  students={students}
                  selectedClass={selectedClass}
                  selectedStudentId={selectedStudentId}
                  onSelectClass={handleSelectClass}
                  onSelectStudent={setSelectedStudentId}
                />
              )}

              {activeMenu === 'PDF' && (
                <PdfExportView
                  students={students}
                  selectedClass={selectedClass}
                  onSelectClass={handleSelectClass}
                />
              )}

              {activeMenu === 'SETTINGS' && (
                <SheetsSettingsView
                  googleUserEmail={effectiveGoogleEmail}
                  hasGoogleSession={hasGoogleSession}
                  oauthServerConfigured={oauthServerConfigured}
                  cloudHealth={cloudHealth}
                  isOnline={isOnline}
                  sheetsConfig={sheetsConfig}
                  syncStatus={syncStatus}
                  syncError={syncError}
                  syncQueue={syncQueue}
                  queueSummary={queueSummary}
                  activityLogs={activityLogs}
                  onSignInGoogle={handleSignInGoogle}
                  onSignOutGoogle={handleSignOutGoogle}
                  onTestConnection={handleTestConnection}
                  onCreateSpreadsheet={handleCreateSpreadsheet}
                  onListSpreadsheets={handleListSpreadsheets}
                  onSelectSpreadsheet={handleSelectSpreadsheet}
                  onManualSyncNow={handleManualSyncNow}
                  onDisconnectSpreadsheet={handleDisconnectSpreadsheet}
                />
              )}
            </>
          )}
        </main>
      </div>

      <RubricReferenceModal
        open={rubricOpen}
        onClose={() => setRubricOpen(false)}
      />

      <SyncConflictModal
        conflict={activeConflict}
        busy={conflictBusy}
        onChooseLocal={handleChooseLocalConflict}
        onChooseServer={handleChooseServerConflict}
        onClose={() => setActiveConflict(null)}
      />
    </div>
  );
}
