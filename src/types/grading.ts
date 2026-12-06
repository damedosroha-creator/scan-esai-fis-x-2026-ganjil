export type ClassCode = 'X-1' | 'X-2' | 'X-3' | 'X-4';

export type QuestionNumber = 1 | 2 | 3 | 4 | 5;

export interface StudentIdentity {
  id: string;
  no: number;
  name: string;
  classCode: ClassCode;
}

export type PhotoStatus =
  | 'Menunggu'
  | 'Menunggu Koneksi'
  | 'Sedang Diproses'
  | 'Berhasil'
  | 'Perlu Diperiksa';

export type ReviewIndicator = 'HIJAU' | 'KUNING' | 'MERAH';

export type StudentOverallStatus =
  | 'BELUM DIUPLOAD'
  | 'MENUNGGU KONEKSI'
  | 'MENUNGGU'
  | 'SEDANG DIPROSES'
  | 'PERLU DIPERIKSA'
  | 'SELESAI';

export interface RubricAspectScore {
  aspectId: string;
  aspectName: string;
  maxPoints: number;
  awardedPoints: number;
  met: boolean;
  evidence: string;
}

export interface ManualEditRecord {
  timestamp: string;
  previousAiScore: number;
  previousScore: number | null;
  newScore: number;
  note: string;
}

export interface ExtractedFragment {
  photoId: string;
  photoFileName: string;
  questionNumber: QuestionNumber | null;
  ocrText: string;
  isContinuation: boolean;
  unreadable: boolean;
  confidenceNote: string;
}

export interface QuestionGradeResult {
  questionNumber: QuestionNumber;
  topic: string;
  recognized: boolean;
  ocrText: string;
  aspects: RubricAspectScore[];
  aiScore: number | null;
  score: number | null;
  maxScore: 8;
  reasoning: string;
  indicator: ReviewIndicator;
  needsReview: boolean;
  sourcePhotoIds: string[];
  conflictDetected: boolean;
  conflictPhotoIds: string[];
  conflictOptions?: Array<{
    photoId: string;
    photoFileName: string;
    ocrText: string;
    proposedScore: number;
    reasoning: string;
  }>;
  conflictResolvedPhotoId?: string;
  manualEdit?: ManualEditRecord;
  editHistory: ManualEditRecord[];
}

export interface PhotoSubmission {
  id: string;
  studentId: string;
  fileName: string;
  mimeType: string;
  imageUrl: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderPath?: string;
  idempotencyKey?: string;
  isOfflinePending?: boolean;
  uploadedAt: string;
  processedAt?: string;
  status: PhotoStatus;
  detectedQuestions: QuestionNumber[];
  unreadable: boolean;
  errorMessage?: string;
  ocrSummary?: string;
  fragments: ExtractedFragment[];
}

export interface StudentRecord {
  student: StudentIdentity;
  photos: PhotoSubmission[];
  questions: Record<QuestionNumber, QuestionGradeResult>;
  totalPoints: number | null;
  grade100: number | null;
  status: StudentOverallStatus;
  version?: number;
  lastUpdatedAt: string | null;
  sheetsSyncedAt: string | null;
  pendingOfflineSync?: boolean;
  pendingResetOffline?: boolean;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  action:
    | 'UPLOAD_FOTO'
    | 'SCAN_AI'
    | 'EDIT_NILAI'
    | 'KONFLIK_SELESAI'
    | 'HAPUS_FOTO'
    | 'RESET_MURID'
    | 'SINKRON_SHEETS'
    | 'AUTH_GOOGLE';
  studentId: string;
  studentName: string;
  classCode: ClassCode;
  detail: string;
}

export interface SyncQueueItem {
  id: string;
  idempotencyKey?: string;
  type: 'UPSERT_STUDENT' | 'RESET_STUDENT';
  studentId: string;
  classCode: ClassCode;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface GoogleSheetsConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  connectedEmail?: string;
  lastSyncedAt?: string;
}

export interface AppDatabase {
  students: Record<string, StudentRecord>;
  activityLogs: ActivityLogEntry[];
  syncQueue: SyncQueueItem[];
  sheetsConfig: GoogleSheetsConfig | null;
}

export type SyncConnectionStatus =
  | 'BELUM_TERHUBUNG'
  | 'TERHUBUNG'
  | 'MENYINKRONKAN'
  | 'GAGAL_SINKRONISASI';

export type SyncPhaseStatus =
  | 'ONLINE – TERHUBUNG'
  | 'OFFLINE – TIDAK ADA INTERNET'
  | 'MENUNGGU SINKRONISASI'
  | 'UPLOAD FOTO BERLANGSUNG'
  | 'SEDANG MEMPROSES OCR'
  | 'SEDANG DINILAI AI'
  | 'MENYINKRONKAN GOOGLE SHEETS'
  | 'SEMUA DATA TERSINKRON'
  | 'SINKRONISASI GAGAL – COBA LAGI';

export interface OfflinePhotoRecord {
  localPhotoId: string;
  idempotencyKey: string;
  studentId: string;
  classCode: ClassCode;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  capturedAt: string;
  uploadStatus:
    | 'MENUNGGU_KONEKSI'
    | 'UPLOAD_BERLANGSUNG'
    | 'SELESAI_DRIVE'
    | 'SELESAI'
    | 'GAGAL';
  driveUploadSessionUri?: string;
  uploadedBytes: number;
  totalBytes: number;
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderPath?: string;
  errorMessage?: string;
}

export type OfflineQueueActionType =
  | 'UPLOAD_AND_GRADE_PHOTO'
  | 'EDIT_SCORE'
  | 'RESOLVE_CONFLICT'
  | 'DELETE_PHOTO'
  | 'RESET_STUDENT';

export interface OfflineQueueItem {
  id: string;
  idempotencyKey: string;
  type: OfflineQueueActionType;
  studentId: string;
  classCode: ClassCode;
  baseVersion: number;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'CONFLICT' | 'FAILED';
  payload: Record<string, unknown>;
}

export interface SyncConflictRecord {
  conflictId: string;
  queueItemId: string;
  studentId: string;
  studentName: string;
  classCode: ClassCode;
  localRecord: StudentRecord;
  serverRecord: StudentRecord;
  localUpdatedAt: string;
  serverUpdatedAt: string;
  createdAt: string;
}

export interface CloudHealthStatus {
  serverOk: boolean;
  databaseMode: 'postgres' | 'file' | 'memory';
  geminiConfigured: boolean;
  oauthServerConfigured: boolean;
  googleConnected: boolean;
  googleEmail: string | null;
  authMode: 'server_oauth' | 'bearer' | 'none';
  spreadsheetConfigured: boolean;
  spreadsheetId: string | null;
  spreadsheetTitle: string | null;
  spreadsheetUrl: string | null;
  driveFolderName: string;
  lastSyncedAt: string | null;
  storageWarning?: string;
  envConfigured?: {
    geminiApiKey: boolean;
    appUrl: boolean;
    databaseUrl: boolean;
    googleClientId: boolean;
    googleClientSecret: boolean;
    googleRedirectUri: boolean;
    googleTokenEncryptionKey: boolean;
    googleSpreadsheetId: boolean;
  };
}
