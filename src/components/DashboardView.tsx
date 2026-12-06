import React from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CloudOff,
  FileSpreadsheet,
  HardDrive,
  RefreshCw,
  Sparkles,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../data/students.ts';
import type {
  ActivityLogEntry,
  ClassCode,
  CloudHealthStatus,
  GoogleSheetsConfig,
  StudentRecord,
  SyncConnectionStatus,
  SyncPhaseStatus,
} from '../types/grading.ts';
import type { QueueCountsSummary } from '../utils/syncEngine.ts';

interface DashboardViewProps {
  students: Record<string, StudentRecord>;
  activityLogs: ActivityLogEntry[];
  sheetsConfig: GoogleSheetsConfig | null;
  syncStatus: SyncConnectionStatus;
  syncPhase: SyncPhaseStatus;
  isOnline: boolean;
  queueSummary: QueueCountsSummary;
  cloudHealth: CloudHealthStatus | null;
  onSyncPendingNow: () => void;
  onNavigateToScanner: (classCode: ClassCode, studentId?: string) => void;
  onNavigateToRoster: (classCode: ClassCode) => void;
  onNavigateToSettings: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  students,
  activityLogs,
  sheetsConfig,
  syncStatus,
  syncPhase,
  isOnline,
  queueSummary,
  cloudHealth,
  onSyncPendingNow,
  onNavigateToScanner,
  onNavigateToRoster,
  onNavigateToSettings,
}) => {
  const allRecords = Object.values(students);
  const totalStudents = allRecords.length;
  const uploadedCount = allRecords.filter((r) => r.photos.length > 0).length;
  const gradedCount = allRecords.filter((r) => r.totalPoints !== null).length;
  const needsReviewCount = allRecords.filter(
    (r) => r.status === 'PERLU DIPERIKSA'
  ).length;
  const unprocessedCount = allRecords.filter(
    (r) => r.status === 'BELUM DIUPLOAD'
  ).length;

  const classStats = CLASS_LIST.map((classCode) => {
    const roster = STUDENTS_BY_CLASS[classCode];
    const records = roster.map((s) => students[s.id]).filter(Boolean);
    const uploaded = records.filter((r) => r.photos.length > 0).length;
    const graded = records.filter((r) => r.totalPoints !== null).length;
    const review = records.filter((r) => r.status === 'PERLU DIPERIKSA').length;
    const unprocessed = records.filter(
      (r) => r.status === 'BELUM DIUPLOAD'
    ).length;

    const scoredGrades = records
      .map((r) => r.grade100)
      .filter((g): g is number => typeof g === 'number');
    const avg100 =
      scoredGrades.length > 0
        ? (
            scoredGrades.reduce((a, b) => a + b, 0) / scoredGrades.length
          ).toFixed(1)
        : '-';

    return {
      classCode,
      total: roster.length,
      uploaded,
      graded,
      review,
      unprocessed,
      avg100,
    };
  });

  const renderSyncLabel = () => {
    if (!isOnline) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 whitespace-nowrap">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          MODE OFFLINE
        </span>
      );
    }
    if (syncStatus === 'MENYINKRONKAN') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-800 whitespace-nowrap">
          <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
          MENYINKRONKAN
        </span>
      );
    }
    if (syncStatus === 'GAGAL_SINKRONISASI') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-700 whitespace-nowrap">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          GAGAL SINKRONISASI
        </span>
      );
    }
    if (syncStatus === 'TERHUBUNG' && sheetsConfig) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          TERHUBUNG
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 whitespace-nowrap">
        <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        BELUM TERHUBUNG
      </span>
    );
  };

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F274D] md:text-3xl">
            Ringkasan Koreksi Esai Fisika Kelas X
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Pantau progres pemindaian lembar jawaban, status pemeriksaan AI, penyimpanan offline IndexedDB, dan sinkronisasi Google Sheets &amp; Drive.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateToScanner('X-1')}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F274D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] focus-visible:outline-2 focus-visible:outline-[#0F274D] whitespace-nowrap shrink-0"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          Mulai Pindai Jawaban
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Total Murid</p>
          <p className="mt-2 font-mono text-3xl font-bold text-[#0F274D] tabular-nums">
            {totalStudents}
          </p>
          <p className="mt-1 text-xs text-slate-500">4 kelas (X-1 s.d. X-4)</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Sudah Diupload</p>
          <p className="mt-2 font-mono text-3xl font-bold text-[#0F274D] tabular-nums">
            {uploadedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Murid memiliki foto</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Sudah Dinilai AI</p>
          <p className="mt-2 font-mono text-3xl font-bold text-emerald-700 tabular-nums">
            {gradedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Memiliki skor esai</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Perlu Diperiksa</p>
          <p className="mt-2 font-mono text-3xl font-bold text-amber-700 tabular-nums">
            {needsReviewCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Tinjauan atau konflik</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Belum Diproses</p>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-700 tabular-nums">
            {unprocessedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Menunggu unggahan</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500">
              Google Sheets
            </p>
            <div className="mt-2">{renderSyncLabel()}</div>
            <p className="mt-1 text-xs text-slate-500 truncate">
              {sheetsConfig
                ? sheetsConfig.spreadsheetTitle
                : queueSummary.totalPendingCount > 0
                  ? `${queueSummary.totalPendingCount} antrean lokal`
                  : 'Atur koneksi spreadsheet'}
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateToSettings}
            className="mt-3 text-left text-xs font-semibold text-[#0F274D] hover:underline"
          >
            Kelola Sinkronisasi →
          </button>
        </div>
      </div>

      {/* Network, Cloud & Offline Sync Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#0F274D]">
              Status Jaringan, Cloud &amp; Antrean Offline (PWA)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Status aktif saat ini:{' '}
              <span className="font-semibold text-[#0F274D]">{syncPhase}</span>
            </p>
          </div>
          {isOnline && queueSummary.totalPendingCount > 0 && (
            <button
              type="button"
              onClick={onSyncPendingNow}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F274D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163669]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Sinkronkan {queueSummary.totalPendingCount} Antrean Sekarang
            </button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500 flex items-center gap-1.5">
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
              )}
              Jaringan
            </p>
            <p
              className={`mt-1 font-bold ${
                isOnline ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500 flex items-center gap-1.5">
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0F274D]" aria-hidden="true" />
              Google Sheets
            </p>
            <p className="mt-1 font-bold text-slate-800 truncate">
              {syncStatus === 'TERHUBUNG' && sheetsConfig
                ? 'Terhubung'
                : sheetsConfig
                  ? 'Siap / Terpilih'
                  : 'Belum Terhubung'}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500 flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5 text-[#0F274D]" aria-hidden="true" />
              Google Drive
            </p>
            <p className="mt-1 font-bold text-slate-800 truncate">
              {cloudHealth?.googleConnected ? 'Terhubung' : 'Belum Login'}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#0F274D]" aria-hidden="true" />
              Gemini AI OCR
            </p>
            <p className="mt-1 font-bold text-slate-800">
              {!isOnline
                ? 'Menunggu Koneksi'
                : cloudHealth?.geminiConfigured === false
                  ? 'Belum Dikonfigurasi'
                  : 'Siap Online'}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500">Foto Lokal &amp; Antrean</p>
            <p className="mt-1 font-mono font-bold text-[#0F274D] tabular-nums">
              {queueSummary.localPhotoCount} foto · {queueSummary.totalPendingCount}{' '}
              antrean
            </p>
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-slate-500">Sinkronisasi Terakhir</p>
            <p className="mt-1 font-mono font-semibold text-slate-800 truncate tabular-nums">
              {sheetsConfig?.lastSyncedAt
                ? new Date(sheetsConfig.lastSyncedAt).toLocaleString('id-ID')
                : 'Belum pernah'}
            </p>
          </div>
        </div>
      </section>

      {/* Class Breakdown Table */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-[#0F274D]">
              Rekap Progres per Kelas
            </h2>
            <p className="text-xs text-slate-500">
              Jumlah murid sesuai daftar resmi kelas X-1 sampai X-4
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-6 py-3">Kelas</th>
                <th className="px-4 py-3 text-right">Jumlah Murid</th>
                <th className="px-4 py-3 text-right">Foto Diupload</th>
                <th className="px-4 py-3 text-right">Dinilai AI</th>
                <th className="px-4 py-3 text-right">Perlu Diperiksa</th>
                <th className="px-4 py-3 text-right">Belum Diproses</th>
                <th className="px-4 py-3 text-right">Rata-rata (100)</th>
                <th className="px-6 py-3 text-right">Aksi Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {classStats.map((row) => (
                <tr key={row.classCode} className="hover:bg-slate-50/80">
                  <td className="px-6 py-3.5 font-bold text-[#0F274D]">
                    Kelas {row.classCode}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800">
                    {row.total}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800">
                    {row.uploaded}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                    {row.graded}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-amber-700">
                    {row.review}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600">
                    {row.unprocessed}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-[#0F274D]">
                    {row.avg100}
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    <div className="inline-flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onNavigateToRoster(row.classCode)}
                        className="text-xs font-semibold text-slate-600 hover:text-[#0F274D] whitespace-nowrap"
                      >
                        Daftar Nilai
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigateToScanner(row.classCode)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#0F274D]/20 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-[#0F274D] hover:bg-[#0F274D] hover:text-white transition-colors whitespace-nowrap"
                      >
                        Scan
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent Activity */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#0F274D]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#0F274D]">
              Aktivitas Koreksi Terbaru
            </h2>
          </div>
          {sheetsConfig && (
            <a
              href={sheetsConfig.spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F274D] hover:underline"
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              Buka Spreadsheet
            </a>
          )}
        </div>

        {activityLogs.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-slate-500">
            Belum ada aktivitas pemindaian atau perubahan nilai. Mulai dengan mengunggah foto lembar jawaban murid di menu Scanner OCR.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {activityLogs.slice(0, 8).map((log) => (
              <li
                key={log.id}
                className="flex flex-col gap-1 px-6 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-sm text-slate-800">
                  <span className="font-semibold text-[#0F274D]">
                    {log.studentName}
                  </span>{' '}
                  <span className="text-slate-400">·</span>{' '}
                  <span className="font-medium text-slate-600">
                    {log.classCode}
                  </span>{' '}
                  <span className="text-slate-400">·</span> {log.detail}
                </div>
                <time className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                  {new Date(log.timestamp).toLocaleString('id-ID')}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
