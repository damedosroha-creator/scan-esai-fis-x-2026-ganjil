import React from 'react';
import { Download, FileText } from 'lucide-react';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../data/students.ts';
import type { ClassCode, StudentRecord } from '../types/grading.ts';
import { downloadClassGradesPdf } from '../utils/pdfExport.ts';
import { formatPdfScoreCell } from '../utils/scoring.ts';

interface PdfExportViewProps {
  students: Record<string, StudentRecord>;
  selectedClass: ClassCode;
  onSelectClass: (classCode: ClassCode) => void;
}

export const PdfExportView: React.FC<PdfExportViewProps> = ({
  students,
  selectedClass,
  onSelectClass,
}) => {
  const previewRoster = STUDENTS_BY_CLASS[selectedClass];

  return (
    <div className="space-y-6">
      {/* Download Per Class Cards */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="border-b border-slate-200 pb-4">
          <h1 className="text-xl font-bold text-[#0F274D]">
            Download Daftar Nilai PDF per Kelas
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Unduh rekap nilai esai Fisika Kelas X dalam format A4 Landscape siap cetak. Nilai yang belum tersedia ditampilkan sebagai tanda &ldquo;-&rdquo;.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {CLASS_LIST.map((cls) => {
            const roster = STUDENTS_BY_CLASS[cls];
            const gradedCount = roster.filter(
              (s) => students[s.id]?.totalPoints !== null
            ).length;
            const isSelected = selectedClass === cls;

            return (
              <div
                key={cls}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  isSelected
                    ? 'border-[#0F274D] bg-slate-50/80'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-[#0F274D]">
                      Kelas {cls}
                    </h2>
                    <FileText
                      className="h-5 w-5 text-[#0F274D]"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-2 text-sm text-slate-600 tabular-nums">
                    Total murid: <span className="font-bold">{roster.length}</span>
                  </p>
                  <p className="text-sm text-slate-600 tabular-nums">
                    Sudah dinilai:{' '}
                    <span className="font-bold text-emerald-700">
                      {gradedCount}
                    </span>
                  </p>
                </div>

                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => downloadClassGradesPdf(cls, students)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] whitespace-nowrap"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download PDF {cls}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectClass(cls)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {isSelected ? 'Sedang Dipratinjau' : `Pratinjau ${cls}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Preview Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0F274D]">
              Pratinjau Format PDF — DAFTAR NILAI ESAI FISIKA KELAS X ({selectedClass})
            </h2>
            <p className="text-xs text-slate-500">
              Format cetak: Kertas A4 Landscape · Konversi Nilai = (Total Poin ÷ 40) × 100
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadClassGradesPdf(selectedClass, students)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163669] whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Unduh PDF {selectedClass}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-[#0F274D]">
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
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {previewRoster.map((student) => {
                const rec = students[student.id];
                return (
                  <tr key={student.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-center font-mono text-xs text-slate-600 tabular-nums">
                      {student.no}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {student.name}
                    </td>
                    <td className="px-3 py-2.5 text-center text-xs text-slate-600">
                      {student.classCode}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {formatPdfScoreCell(rec?.questions[1]?.score)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {formatPdfScoreCell(rec?.questions[2]?.score)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {formatPdfScoreCell(rec?.questions[3]?.score)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {formatPdfScoreCell(rec?.questions[4]?.score)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {formatPdfScoreCell(rec?.questions[5]?.score)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-[#0F274D] tabular-nums">
                      {formatPdfScoreCell(rec?.totalPoints)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-[#0F274D] tabular-nums">
                      {formatPdfScoreCell(rec?.grade100)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
