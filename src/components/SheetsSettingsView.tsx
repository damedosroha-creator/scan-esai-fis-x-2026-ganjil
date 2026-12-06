import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  CloudOff,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  FolderOpen,
  LogOut,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  CloudHealthStatus,
  GoogleSheetsConfig,
  SyncConnectionStatus,
  SyncQueueItem,
} from '../types/grading.ts';
import type { QueueCountsSummary } from '../utils/syncEngine.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface DriveSpreadsheetFile {
  id: string;
  name: string;
  webViewLink?: string;
  modifiedTime?: string;
}

interface SheetsSettingsViewProps {
  googleUserEmail: string | null;
  hasGoogleSession: boolean;
  oauthServerConfigured: boolean;
  cloudHealth: CloudHealthStatus | null;
  isOnline: boolean;
  sheetsConfig: GoogleSheetsConfig | null;
  syncStatus: SyncConnectionStatus;
  syncError: string | null;
  syncQueue: SyncQueueItem[];
  queueSummary: QueueCountsSummary;
  activityLogs: ActivityLogEntry[];
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
  onTestConnection: () => Promise<{
    googleConnected: boolean;
    sheetsOk: boolean;
    driveOk: boolean;
    geminiOk: boolean;
    message?: string;
    error?: string;
  }>;
  onCreateSpreadsheet: (title: string) => Promise<void>;
  onListSpreadsheets: () => Promise<DriveSpreadsheetFile[]>;
  onSelectSpreadsheet: (spreadsheetId: string) => Promise<void>;
  onManualSyncNow: () => Promise<void>;
  onDisconnectSpreadsheet: () => Promise<void>;
}

function parseSpreadsheetIdFromInput(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  return trimmed;
}

export const SheetsSettingsView: React.FC<SheetsSettingsViewProps> = ({
  googleUserEmail,
  hasGoogleSession,
  oauthServerConfigured,
  cloudHealth,
  isOnline,
  sheetsConfig,
  syncStatus,
  syncError,
  syncQueue,
  queueSummary,
  activityLogs,
  onSignInGoogle,
  onSignOutGoogle,
  onTestConnection,
  onCreateSpreadsheet,
  onListSpreadsheets,
  onSelectSpreadsheet,
  onManualSyncNow,
  onDisconnectSpreadsheet,
}) => {
  const [newSheetTitle, setNewSheetTitle] = useState(
    'DAFTAR NILAI ESAI FISIKA KELAS X'
  );
  const [manualIdInput, setManualIdInput] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveSpreadsheetFile[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResultMsg, setTestResultMsg] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<string | null>(null);
  const [pendingSelectSpreadsheetId, setPendingSelectSpreadsheetId] = useState<
    string | null
  >(null);

  const handleLoadSpreadsheets = async () => {
    setLoadingList(true);
    setLocalMsg(null);
    try {
      const files = await onListSpreadsheets();
      setDriveFiles(files);
      if (files.length === 0) {
        setLocalMsg(
          'Belum ditemukan spreadsheet yang dibuat melalui aplikasi ini. Buat spreadsheet baru atau tempel ID/URL spreadsheet Anda.'
        );
      }
    } catch (err: unknown) {
      setLocalMsg(
        err instanceof Error ? err.message : 'Gagal memuat daftar spreadsheet.'
      );
    } finally {
      setLoadingList(false);
    }
  };

  const handleRunTest = async () => {
    setTestingConn(true);
    setTestResultMsg(null);
    try {
      const res = await onTestConnection();
      setTestResultMsg(
        `Hasil Uji Koneksi — Akun Google: ${
          res.googleConnected ? 'Terhubung' : 'Belum Login'
        } | Google Sheets: ${res.sheetsOk ? 'OK' : 'Belum Siap'} | Google Drive: ${
          res.driveOk ? 'OK' : 'Belum Siap'
        } | Gemini AI: ${res.geminiOk ? 'OK' : 'Belum Dikonfigurasi'}${
          res.error ? ` (${res.error})` : ''
        }`
      );
    } catch (err: unknown) {
      setTestResultMsg(
        err instanceof Error ? err.message : 'Gagal menguji koneksi cloud.'
      );
    } finally {
      setTestingConn(false);
    }
  };

  const renderStatusPill = () => {
    if (!isOnline) {
      return (
        <span className="inline-flex items-center gap-2 text-sm font-bold text-amber-700">
          <CloudOff className="h-4 w-4" aria-hidden="true" />
          OFFLINE – MODE LOKAL
        </span>
      );
    }
    if (syncStatus === 'MENYINKRONKAN') {
      return (
        <span className="inline-flex items-center gap-2 text-sm font-bold text-blue-800">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          MENYINKRONKAN
        </span>
      );
    }
    if (syncStatus === 'GAGAL_SINKRONISASI') {
      return (
        <span className="inline-flex items-center gap-2 text-sm font-bold text-red-700">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          GAGAL SINKRONISASI
        </span>
      );
    }
    if (syncStatus === 'TERHUBUNG' && sheetsConfig && hasGoogleSession) {
      return (
        <span className="inline-flex items-center gap-2 text-sm font-bold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          TERHUBUNG
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-600">
        <CloudOff className="h-4 w-4" aria-hidden="true" />
        BELUM TERHUBUNG
      </span>
    );
  };

  const totalQueueCount = Math.max(
    queueSummary.totalPendingCount,
    syncQueue.length
  );

  return (
    <div className="space-y-6">
      {/* Koneksi Google & Status Cloud */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0F274D]">
              Koneksi Google &amp; Status Cloud
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Kelola otorisasi OAuth 2.0 Google untuk sinkronisasi Google Sheets (REKAP X-1 s.d. X-4, DETAIL KOREKSI, LOG AKTIVITAS) dan penyimpanan permanen Google Drive.
            </p>
          </div>
          <div className="shrink-0">{renderStatusPill()}</div>
        </div>

        {/* 9 Required Cloud Status Readouts */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">1. Status Akun Google</p>
            <p className="mt-1 text-sm font-bold text-[#0F274D]">
              {hasGoogleSession ? 'Terhubung (Aktif)' : 'Belum Terhubung'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">2. Email Google Terhubung</p>
            <p className="mt-1 text-sm font-bold text-slate-900 truncate">
              {googleUserEmail || cloudHealth?.googleEmail || '-'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">3. Status Google Sheets</p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {sheetsConfig && hasGoogleSession
                ? 'Terhubung & Siap Sinkron'
                : sheetsConfig
                  ? 'Spreadsheet Terpilih (Perlu Login)'
                  : 'Belum Ada Spreadsheet'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">4. Status Google Drive</p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {hasGoogleSession
                ? 'Siap Upload Resumable v3'
                : 'Menunggu Otorisasi Google'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500 flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-[#0F274D]" aria-hidden="true" />
              5. Status Gemini AI
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {!isOnline
                ? 'Menunggu Koneksi (Offline)'
                : cloudHealth?.geminiConfigured === false
                  ? 'GEMINI_API_KEY Belum Diisi'
                  : 'Aktif (Server-Side)'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">6. ID Spreadsheet</p>
            <p className="mt-1 font-mono text-xs font-bold text-[#0F274D] truncate">
              {sheetsConfig?.spreadsheetId || '-'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500 flex items-center gap-1">
              <FolderOpen className="h-3.5 w-3.5 text-[#0F274D]" aria-hidden="true" />
              7. Folder Utama Google Drive
            </p>
            <p className="mt-1 text-xs font-bold text-slate-900 truncate">
              {cloudHealth?.driveFolderName || 'SCAN-ESAI FISIKA KELAS X'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">8. Waktu Sinkronisasi Terakhir</p>
            <p className="mt-1 font-mono text-xs font-bold text-slate-900 tabular-nums">
              {sheetsConfig?.lastSyncedAt
                ? new Date(sheetsConfig.lastSyncedAt).toLocaleString('id-ID')
                : 'Belum pernah'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-semibold text-slate-500">9. Antrean Belum Disinkronkan</p>
            <p className="mt-1 font-mono text-sm font-bold text-[#0F274D] tabular-nums">
              {totalQueueCount} item ({queueSummary.pendingPhotosCount} foto ·{' '}
              {queueSummary.pendingGradesCount} nilai)
            </p>
          </div>
        </div>

        {/* Action Buttons Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            {!hasGoogleSession ? (
              <button
                type="button"
                disabled={signingIn || !isOnline}
                onClick={async () => {
                  if (oauthServerConfigured) {
                    window.location.assign('/api/auth/google');
                    return;
                  }
                  setSigningIn(true);
                  setLocalMsg(null);
                  try {
                    await onSignInGoogle();
                  } catch (err: unknown) {
                    setLocalMsg(
                      err instanceof Error
                        ? err.message
                        : 'Gagal masuk dengan akun Google.'
                    );
                  } finally {
                    setSigningIn(false);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] disabled:opacity-50"
              >
                {signingIn ? 'Membuka Login Google...' : 'HUBUNGKAN GOOGLE'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onSignOutGoogle()}
                className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-100"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                PUTUSKAN KONEKSI
              </button>
            )}

            <button
              type="button"
              disabled={testingConn || !isOnline}
              onClick={() => void handleRunTest()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#0F274D] bg-white px-4 py-2 text-xs font-semibold text-[#0F274D] hover:bg-slate-50 disabled:opacity-50"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              {testingConn ? 'Menguji Koneksi...' : 'UJI KONEKSI'}
            </button>

            <button
              type="button"
              disabled={!hasGoogleSession || !isOnline || busyAction}
              onClick={async () => {
                setBusyAction(true);
                setLocalMsg(null);
                try {
                  await onManualSyncNow();
                } catch (err: unknown) {
                  setLocalMsg(
                    err instanceof Error ? err.message : 'Gagal sinkronisasi.'
                  );
                } finally {
                  setBusyAction(false);
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              SINKRONKAN SEKARANG
            </button>
          </div>

          {cloudHealth && (
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>
                Mode Penyimpanan Server:{' '}
                <strong className="uppercase text-slate-700">
                  {cloudHealth.databaseMode}
                </strong>
              </span>
              <span>·</span>
              <span>
                OAuth Server:{' '}
                <strong className="text-slate-700">
                  {oauthServerConfigured ? 'Aktif' : 'Fallback Popup'}
                </strong>
              </span>
              {cloudHealth.envConfigured && (
                <>
                  <span>·</span>
                  <span>
                    Enkripsi Token:{' '}
                    <strong className="text-slate-700">
                      {cloudHealth.envConfigured.googleTokenEncryptionKey
                        ? 'Kunci Khusus'
                        : 'Bawaan'}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    APP URL:{' '}
                    <strong className="text-slate-700">
                      {cloudHealth.envConfigured.appUrl
                        ? 'Dikonfigurasi'
                        : 'Otomatis'}
                    </strong>
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {(syncError || localMsg) && (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            {syncError || localMsg}
          </div>
        )}

        {testResultMsg && (
          <div
            role="status"
            className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-[#0F274D]"
          >
            {testResultMsg}
          </div>
        )}
      </section>

      {/* Active Spreadsheet Info & Selection */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0F274D]">
              Spreadsheet Tujuan &amp; Antrean Sinkronisasi
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Data tidak akan ditandai tersinkron sebelum Google Sheets mengonfirmasi penyimpanan berhasil.
            </p>
          </div>
          {sheetsConfig && (
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={sheetsConfig.spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F274D] px-3.5 py-2 text-xs font-semibold text-[#0F274D] hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Buka Google Sheets
              </a>
              <button
                type="button"
                onClick={() => void onDisconnectSpreadsheet()}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Putuskan Tautan Spreadsheet
              </button>
            </div>
          )}
        </div>

        {sheetsConfig ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-[#0F274D]">
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                {sheetsConfig.spreadsheetTitle}
              </div>
              <span className="font-mono text-xs text-slate-500">
                ID: {sheetsConfig.spreadsheetId}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600">
              Terakhir tersinkron:{' '}
              {sheetsConfig.lastSyncedAt
                ? new Date(sheetsConfig.lastSyncedAt).toLocaleString('id-ID')
                : 'Belum pernah'}
              {' · '}Antrean tertunda:{' '}
              <span className="font-mono font-bold text-[#0F274D]">
                {totalQueueCount}
              </span>
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Create new spreadsheet */}
            <div className="rounded-lg border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F274D]">
                <FilePlus2 className="h-4 w-4" aria-hidden="true" />
                Buat Spreadsheet Nilai Baru
              </div>
              <p className="text-xs text-slate-600">
                Otomatis membuat tab REKAP X-1, REKAP X-2, REKAP X-3, REKAP X-4, DETAIL KOREKSI, dan LOG AKTIVITAS lengkap dengan seluruh daftar murid.
              </p>
              <div>
                <label
                  htmlFor="new-sheet-title"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Judul Spreadsheet
                </label>
                <input
                  id="new-sheet-title"
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <button
                type="button"
                disabled={!hasGoogleSession || busyAction || !isOnline}
                onClick={async () => {
                  setBusyAction(true);
                  setLocalMsg(null);
                  try {
                    await onCreateSpreadsheet(newSheetTitle);
                  } catch (err: unknown) {
                    setLocalMsg(
                      err instanceof Error
                        ? err.message
                        : 'Gagal membuat spreadsheet.'
                    );
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="w-full rounded-lg bg-[#0F274D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] disabled:opacity-50"
              >
                {busyAction
                  ? 'Membuat & Menyinkronkan...'
                  : 'Buat & Hubungkan Spreadsheet'}
              </button>
            </div>

            {/* Select existing spreadsheet */}
            <div className="rounded-lg border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F274D]">
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  Pilih Spreadsheet yang Sudah Ada
                </div>
                <button
                  type="button"
                  disabled={!hasGoogleSession || loadingList || !isOnline}
                  onClick={() => void handleLoadSpreadsheets()}
                  className="text-xs font-semibold text-[#0F274D] hover:underline disabled:opacity-50"
                >
                  {loadingList ? 'Memuat...' : 'Muat dari Drive'}
                </button>
              </div>

              {driveFiles.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {driveFiles.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPendingSelectSpreadsheetId(f.id)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-slate-50"
                    >
                      <span className="font-semibold text-slate-800 truncate">
                        {f.name}
                      </span>
                      <span className="text-[#0F274D] font-semibold shrink-0 ml-2">
                        Pilih
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div>
                <label
                  htmlFor="existing-sheet-id"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Atau Tempel URL / ID Google Spreadsheet
                </label>
                <input
                  id="existing-sheet-id"
                  type="text"
                  value={manualIdInput}
                  onChange={(e) => setManualIdInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <button
                type="button"
                disabled={
                  !hasGoogleSession ||
                  !manualIdInput.trim() ||
                  busyAction ||
                  !isOnline
                }
                onClick={() =>
                  setPendingSelectSpreadsheetId(
                    parseSpreadsheetIdFromInput(manualIdInput)
                  )
                }
                className="w-full rounded-lg border border-[#0F274D] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F274D] hover:bg-slate-50 disabled:opacity-50"
              >
                Hubungkan &amp; Sinkronkan Spreadsheet Ini
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Activity Logs */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-bold text-[#0F274D]">
            Log Aktivitas Koreksi &amp; Sinkronisasi ({activityLogs.length})
          </h2>
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-2.5">Waktu</th>
                <th className="px-4 py-2.5">Aksi</th>
                <th className="px-4 py-2.5">Kelas</th>
                <th className="px-4 py-2.5">Murid</th>
                <th className="px-4 py-2.5">Rincian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activityLogs.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    Belum ada catatan aktivitas.
                  </td>
                </tr>
              ) : (
                activityLogs.slice(0, 50).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                      {new Date(log.timestamp).toLocaleString('id-ID')}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-[#0F274D] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                      {log.classCode}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {log.studentName}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{log.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmModal
        open={Boolean(pendingSelectSpreadsheetId)}
        title="Sinkronkan ke Spreadsheet yang Dipilih?"
        description={`Aplikasi akan memastikan tab REKAP X-1, REKAP X-2, REKAP X-3, REKAP X-4, DETAIL KOREKSI, dan LOG AKTIVITAS tersedia pada spreadsheet ID "${pendingSelectSpreadsheetId}", lalu memperbarui isi tab tersebut dengan data nilai terbaru.`}
        confirmLabel="Ya, Hubungkan & Sinkronkan"
        busy={busyAction}
        onCancel={() => setPendingSelectSpreadsheetId(null)}
        onConfirm={async () => {
          if (!pendingSelectSpreadsheetId) return;
          setBusyAction(true);
          setLocalMsg(null);
          try {
            await onSelectSpreadsheet(pendingSelectSpreadsheetId);
            setPendingSelectSpreadsheetId(null);
            setManualIdInput('');
          } catch (err: unknown) {
            setLocalMsg(
              err instanceof Error
                ? err.message
                : 'Gagal menghubungkan spreadsheet.'
            );
            setPendingSelectSpreadsheetId(null);
          } finally {
            setBusyAction(false);
          }
        }}
      />
    </div>
  );
};
