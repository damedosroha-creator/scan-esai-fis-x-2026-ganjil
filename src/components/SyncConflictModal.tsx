import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import type { SyncConflictRecord } from '../types/grading.ts';
import { formatPdfScoreCell } from '../utils/scoring.ts';

interface SyncConflictModalProps {
  conflict: SyncConflictRecord | null;
  busy: boolean;
  onChooseLocal: (conflict: SyncConflictRecord) => Promise<void>;
  onChooseServer: (conflict: SyncConflictRecord) => Promise<void>;
  onClose: () => void;
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({
  conflict,
  busy,
  onChooseLocal,
  onChooseServer,
  onClose,
}) => {
  if (!conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Penyelesaian Konflik Data Sinkronisasi"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-2xl space-y-5">
        <div className="flex items-start gap-3 border-b border-slate-200 pb-4">
          <AlertTriangle
            className="mt-0.5 h-6 w-6 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-lg font-bold text-[#0F274D]">
              Konflik Data Sinkronisasi — {conflict.studentName} (
              {conflict.classCode})
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Nilai murid ini berubah di server/Google Sheets saat perangkat sedang offline. Data tidak ditimpa otomatis. Pilih versi nilai yang ingin dipertahankan:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-blue-200 bg-slate-50 p-4 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[#0F274D]">
              Data Lokal Perangkat Ini
            </p>
            <p className="font-mono text-xs text-slate-500">
              Diubah: {new Date(conflict.localUpdatedAt).toLocaleString('id-ID')}
            </p>
            <div className="pt-1 text-sm space-y-1">
              <p>
                Total Skor:{' '}
                <strong className="font-mono text-[#0F274D]">
                  {formatPdfScoreCell(conflict.localRecord.totalPoints)} / 40
                </strong>
              </p>
              <p>
                Nilai (100):{' '}
                <strong className="font-mono text-[#0F274D]">
                  {formatPdfScoreCell(conflict.localRecord.grade100)}
                </strong>
              </p>
              <p className="text-xs text-slate-600">
                Foto lokal/rekam: {conflict.localRecord.photos.length} foto · Status:{' '}
                {conflict.localRecord.status}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onChooseLocal(conflict)}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F274D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163669] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Gunakan Data Lokal Perangkat
            </button>
          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-900">
              Data Google Sheets / Server
            </p>
            <p className="font-mono text-xs text-slate-500">
              Diubah:{' '}
              {new Date(conflict.serverUpdatedAt).toLocaleString('id-ID')}
            </p>
            <div className="pt-1 text-sm space-y-1">
              <p>
                Total Skor:{' '}
                <strong className="font-mono text-emerald-900">
                  {formatPdfScoreCell(conflict.serverRecord.totalPoints)} / 40
                </strong>
              </p>
              <p>
                Nilai (100):{' '}
                <strong className="font-mono text-emerald-900">
                  {formatPdfScoreCell(conflict.serverRecord.grade100)}
                </strong>
              </p>
              <p className="text-xs text-slate-600">
                Foto di server: {conflict.serverRecord.photos.length} foto · Status:{' '}
                {conflict.serverRecord.status}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onChooseServer(conflict)}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Gunakan Data Server / Sheets
            </button>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Putuskan Nanti
          </button>
        </div>
      </div>
    </div>
  );
};
