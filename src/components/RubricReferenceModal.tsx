import React from 'react';
import { BookOpen, X } from 'lucide-react';
import { PHYSICS_QUESTIONS, QUESTION_NUMBERS } from '../data/physicsRubric.ts';

interface RubricReferenceModalProps {
  open: boolean;
  onClose: () => void;
}

export const RubricReferenceModal: React.FC<RubricReferenceModalProps> = ({
  open,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rubric-modal-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <BookOpen className="h-5 w-5 text-[#0F274D]" aria-hidden="true" />
            <h2
              id="rubric-modal-title"
              className="text-lg font-bold text-[#0F274D]"
            >
              Soal Esai &amp; Pedoman Penskoran Fisika Kelas X
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan rubrik"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 leading-relaxed">
            <p className="font-semibold text-[#0F274D]">
              Ketentuan Umum Penskoran (Skor 0–8 per soal, Total Maksimal 40 poin)
            </p>
            <p className="mt-1">
              Jika jawaban akhir benar dan siswa menunjukkan sekurang-kurangnya langkah awal relevan, berikan nilai penuh 8 poin. Skor 2 poin diberikan bila terdapat usaha substantif relevan. Konversi skala 100: Nilai = (Total Poin ÷ 40) × 100.
            </p>
          </div>

          {QUESTION_NUMBERS.map((qNum) => {
            const spec = PHYSICS_QUESTIONS[qNum];
            return (
              <section
                key={qNum}
                className="border-t border-slate-200 pt-5 first:border-t-0 first:pt-0"
              >
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-base font-bold text-[#0F274D]">
                    Soal {qNum}: {spec.topic}
                  </h3>
                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                    Maksimal {spec.maxScore} poin
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-700 leading-relaxed">
                  {spec.questionText}
                </p>
                <p className="mt-2 text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="font-semibold text-[#0F274D]">Kunci Ringkas: </span>
                  {spec.solutionSummary}
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-2 pr-4">Aspek Penilaian</th>
                        <th className="py-2 pr-4">Kriteria Rubrik</th>
                        <th className="py-2 text-right">Poin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {spec.aspects.map((asp) => (
                        <tr key={asp.aspectId}>
                          <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">
                            {asp.aspectName}
                          </td>
                          <td className="py-2 pr-4 text-slate-700">{asp.criteria}</td>
                          <td className="py-2 text-right font-mono font-semibold text-[#0F274D] tabular-nums">
                            {asp.maxPoints}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
