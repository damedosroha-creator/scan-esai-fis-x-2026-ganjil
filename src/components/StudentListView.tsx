import React, { useMemo, useState } from 'react';
import { Eye, RotateCcw, Search } from 'lucide-react';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../data/students.ts';
import type {
  ClassCode,
  StudentIdentity,
  StudentOverallStatus,
  StudentRecord,
} from '../types/grading.ts';
import { formatPdfScoreCell } from '../utils/scoring.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface StudentListViewProps {
  students: Record<string, StudentRecord>;
  selectedClass: ClassCode;
  onSelectClass: (classCode: ClassCode) => void;
  onOpenStudentInScanner: (classCode: ClassCode, studentId: string) => void;
  onResetStudent: (studentId: string) => Promise<void>;
}

export const StudentListView: React.FC<StudentListViewProps> = ({
  students,
  selectedClass,
  onSelectClass,
  onOpenStudentInScanner,
  onResetStudent,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'SEMUA' | StudentOverallStatus
  >('SEMUA');
  const [studentToReset, setStudentToReset] =
    useState<StudentIdentity | null>(null);
  const [resetBusy, setResetBusy] = useState(false);

  const roster = STUDENTS_BY_CLASS[selectedClass];

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roster.filter((s) => {
      const rec = students[s.id];
      const matchesQuery =
        !q || s.name.toLowerCase().includes(q) || String(s.no).includes(q);
      const matchesStatus =
        statusFilter === 'SEMUA' || (rec && rec.status === statusFilter);
      return matchesQuery && matchesStatus;
    });
  }, [roster, students, searchQuery, statusFilter]);

  const statusColorClass = (status: StudentOverallStatus) => {
    switch (status) {
      case 'SELESAI':
        return 'text-emerald-700';
      case 'PERLU DIPERIKSA':
        return 'text-amber-700';
      case 'SEDANG DIPROSES':
      case 'MENUNGGU':
        return 'text-blue-800';
      default:
        return 'text-slate-500';
    }
  };

  return (
    <div className="space-y-6">
      {/* Filter Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0F274D]">
              Daftar Murid &amp; Rekap Nilai Esai Fisika
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Urutan nama, ejaan, dan pembagian kelas sesuai daftar resmi kelas X-1 hingga X-4.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            {CLASS_LIST.map((cls) => (
              <button
                key={cls}
                type="button"
                onClick={() => onSelectClass(cls)}
                className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  selectedClass === cls
                    ? 'bg-[#0F274D] text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white hover:text-[#0F274D]'
                }`}
              >
                {cls} ({STUDENTS_BY_CLASS[cls].length})
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label
              htmlFor="roster-search"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Cari Murid di Kelas {selectedClass}
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="roster-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama atau nomor urut..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-[#0F274D] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="roster-status-filter"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Filter Status
            </label>
            <select
              id="roster-status-filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'SEMUA' | StudentOverallStatus)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F274D] focus:outline-none"
            >
              <option value="SEMUA">Semua Status</option>
              <option value="BELUM DIUPLOAD">Belum Diupload</option>
              <option value="SELESAI">Selesai</option>
              <option value="PERLU DIPERIKSA">Perlu Diperiksa</option>
              <option value="SEDANG DIPROSES">Sedang Diproses</option>
            </select>
          </div>
        </div>
      </section>

      {/* Roster Grade Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#0F274D] text-xs font-semibold text-white">
                <th className="px-4 py-3 text-center">NO</th>
                <th className="px-4 py-3">NAMA MURID</th>
                <th className="px-3 py-3 text-center">KELAS</th>
                <th className="px-3 py-3 text-center">ESAI 1</th>
                <th className="px-3 py-3 text-center">ESAI 2</th>
                <th className="px-3 py-3 text-center">ESAI 3</th>
                <th className="px-3 py-3 text-center">ESAI 4</th>
                <th className="px-3 py-3 text-center">ESAI 5</th>
                <th className="px-3 py-3 text-center">TOTAL /40</th>
                <th className="px-3 py-3 text-center">NILAI /100</th>
                <th className="px-3 py-3 text-center">FOTO</th>
                <th className="px-4 py-3">STATUS</th>
                <th className="px-4 py-3 text-right">AKSI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={13}
                    className="px-6 py-10 text-center text-sm text-slate-500"
                  >
                    Tidak ada murid yang cocok dengan filter pencarian.
                  </td>
                </tr>
              ) : (
                filteredRows.map((student) => {
                  const rec = students[student.id];
                  return (
                    <tr key={student.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-center font-mono text-xs text-slate-600 tabular-nums">
                        {student.no}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {student.name}
                      </td>
                      <td className="px-3 py-3 text-center text-xs font-semibold text-slate-600">
                        {student.classCode}
                      </td>
                      <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800">
                        {formatPdfScoreCell(rec?.questions[1]?.score)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800">
                        {formatPdfScoreCell(rec?.questions[2]?.score)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800">
                        {formatPdfScoreCell(rec?.questions[3]?.score)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800">
                        {formatPdfScoreCell(rec?.questions[4]?.score)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono tabular-nums text-slate-800">
                        {formatPdfScoreCell(rec?.questions[5]?.score)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono font-bold text-[#0F274D] tabular-nums">
                        {formatPdfScoreCell(rec?.totalPoints)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono font-bold text-[#0F274D] tabular-nums">
                        {formatPdfScoreCell(rec?.grade100)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-xs text-slate-600 tabular-nums">
                        {rec?.photos.length ?? 0}/10
                      </td>
                      <td
                        className={`px-4 py-3 text-xs font-semibold whitespace-nowrap ${statusColorClass(
                          rec?.status ?? 'BELUM DIUPLOAD'
                        )}`}
                      >
                        {rec?.status ?? 'BELUM DIUPLOAD'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenStudentInScanner(
                                student.classCode,
                                student.id
                              )
                            }
                            aria-label={`Pindai dan periksa ${student.name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#0F274D]/25 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F274D] hover:bg-[#0F274D] hover:text-white transition-colors whitespace-nowrap"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Periksa
                          </button>
                          <button
                            type="button"
                            onClick={() => setStudentToReset(student)}
                            aria-label={`Reset foto dan hasil pemeriksaan ${student.name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Reset
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmModal
        open={Boolean(studentToReset)}
        title={
          studentToReset
            ? `Reset Foto & Hasil Pemeriksaan — ${studentToReset.name}?`
            : ''
        }
        description={
          studentToReset
            ? `Seluruh foto, hasil OCR, dan nilai esai 1–5 milik ${studentToReset.name} (Kelas ${studentToReset.classCode}) akan dihapus dan status dikembalikan ke BELUM DIUPLOAD. Nama murid tetap tersimpan dan murid lain tidak terpengaruh.`
            : ''
        }
        confirmLabel="Ya, Reset Murid Ini"
        danger
        busy={resetBusy}
        onCancel={() => setStudentToReset(null)}
        onConfirm={async () => {
          if (!studentToReset) return;
          setResetBusy(true);
          try {
            await onResetStudent(studentToReset.id);
            setStudentToReset(null);
          } finally {
            setResetBusy(false);
          }
        }}
      />
    </div>
  );
};
