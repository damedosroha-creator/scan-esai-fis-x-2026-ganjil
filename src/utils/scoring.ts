import { PHYSICS_QUESTIONS, QUESTION_NUMBERS } from '../data/physicsRubric.ts';
import type {
  PhotoSubmission,
  QuestionGradeResult,
  QuestionNumber,
  RubricAspectScore,
  StudentIdentity,
  StudentOverallStatus,
  StudentRecord,
} from '../types/grading.ts';

export const MAX_PHOTOS_PER_STUDENT = 10;
export const MAX_SCORE_PER_QUESTION = 8;
export const MAX_TOTAL_POINTS = 40;

export function createEmptyQuestionResult(
  questionNumber: QuestionNumber
): QuestionGradeResult {
  const spec = PHYSICS_QUESTIONS[questionNumber];
  return {
    questionNumber,
    topic: spec.topic,
    recognized: false,
    ocrText: '',
    aspects: spec.aspects.map((a) => ({
      aspectId: a.aspectId,
      aspectName: a.aspectName,
      maxPoints: a.maxPoints,
      awardedPoints: 0,
      met: false,
      evidence: '',
    })),
    aiScore: null,
    score: null,
    maxScore: 8,
    reasoning: '',
    indicator: 'MERAH',
    needsReview: false,
    sourcePhotoIds: [],
    conflictDetected: false,
    conflictPhotoIds: [],
    editHistory: [],
  };
}

export function createEmptyStudentRecord(student: StudentIdentity): StudentRecord {
  return {
    student,
    photos: [],
    questions: {
      1: createEmptyQuestionResult(1),
      2: createEmptyQuestionResult(2),
      3: createEmptyQuestionResult(3),
      4: createEmptyQuestionResult(4),
      5: createEmptyQuestionResult(5),
    },
    totalPoints: null,
    grade100: null,
    status: 'BELUM DIUPLOAD',
    version: 1,
    lastUpdatedAt: null,
    sheetsSyncedAt: null,
  };
}

export function clampQuestionScore(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  const clamped = Math.max(0, Math.min(MAX_SCORE_PER_QUESTION, raw));
  // Round to nearest integer (rubric uses 0, 2, 4, 6, 8 or teacher integer adjustment)
  return Math.round(clamped * 10) / 10;
}

export function calculateTotalPoints(
  questions: Record<QuestionNumber, Pick<QuestionGradeResult, 'score'>>
): number | null {
  let hasAnyScore = false;
  let total = 0;

  for (const qNum of QUESTION_NUMBERS) {
    const val = questions[qNum]?.score;
    if (typeof val === 'number' && Number.isFinite(val)) {
      hasAnyScore = true;
      total += clampQuestionScore(val);
    }
  }

  if (!hasAnyScore) return null;
  return Math.min(MAX_TOTAL_POINTS, Math.round(total * 10) / 10);
}

export function calculateScale100(totalPoints: number | null): number | null {
  if (totalPoints === null || !Number.isFinite(totalPoints)) return null;
  const capped = Math.max(0, Math.min(MAX_TOTAL_POINTS, totalPoints));
  return Math.round(((capped / MAX_TOTAL_POINTS) * 100) * 100) / 100;
}

export function validatePhotoUploadBatch(
  existingCount: number,
  incomingCount: number,
  maxAllowed: number = MAX_PHOTOS_PER_STUDENT
): { allowed: boolean; remainingSlots: number; errorMessage?: string } {
  const remainingSlots = Math.max(0, maxAllowed - existingCount);
  if (incomingCount <= 0) {
    return {
      allowed: false,
      remainingSlots,
      errorMessage: 'Pilih minimal 1 foto lembar jawaban untuk diunggah.',
    };
  }
  if (existingCount >= maxAllowed) {
    return {
      allowed: false,
      remainingSlots: 0,
      errorMessage: `Batas maksimal ${maxAllowed} foto untuk murid ini sudah tercapai. Hapus salah satu foto jika ingin mengunggah foto baru.`,
    };
  }
  if (existingCount + incomingCount > maxAllowed) {
    return {
      allowed: false,
      remainingSlots,
      errorMessage: `Maksimal ${maxAllowed} foto per murid. Saat ini tersisa ${remainingSlots} slot foto (Anda memilih ${incomingCount} foto).`,
    };
  }
  return {
    allowed: true,
    remainingSlots: remainingSlots - incomingCount,
  };
}

export function deriveStudentOverallStatus(
  photos: PhotoSubmission[],
  questions: Record<QuestionNumber, QuestionGradeResult>
): StudentOverallStatus {
  if (photos.length === 0) {
    const hasManualScores = QUESTION_NUMBERS.some(
      (q) => questions[q]?.score !== null
    );
    return hasManualScores ? 'SELESAI' : 'BELUM DIUPLOAD';
  }

  if (photos.some((p) => p.status === 'Sedang Diproses')) {
    return 'SEDANG DIPROSES';
  }
  if (photos.some((p) => p.status === 'Menunggu Koneksi')) {
    return 'MENUNGGU KONEKSI';
  }
  if (photos.some((p) => p.status === 'Menunggu')) {
    return 'MENUNGGU';
  }

  const anyPhotoNeedsReview = photos.some(
    (p) => p.status === 'Perlu Diperiksa' || p.unreadable
  );
  const anyQuestionNeedsReview = QUESTION_NUMBERS.some((q) => {
    const qRes = questions[q];
    return (
      qRes.conflictDetected ||
      (qRes.recognized && (qRes.needsReview || qRes.indicator !== 'HIJAU'))
    );
  });

  if (anyPhotoNeedsReview || anyQuestionNeedsReview) {
    return 'PERLU DIPERIKSA';
  }

  const anyScored = QUESTION_NUMBERS.some((q) => questions[q]?.score !== null);
  return anyScored ? 'SELESAI' : 'PERLU DIPERIKSA';
}

export function formatPdfScoreCell(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return '-';
  }
  return Number.isInteger(score) ? String(score) : score.toFixed(1).replace('.', ',');
}

export function normalizeAspectsForQuestion(
  questionNumber: QuestionNumber,
  rawAspects: Array<Partial<RubricAspectScore>> | undefined
): RubricAspectScore[] {
  const spec = PHYSICS_QUESTIONS[questionNumber];
  return spec.aspects.map((specAspect, idx) => {
    const match =
      rawAspects?.find((a) => a.aspectId === specAspect.aspectId) ??
      rawAspects?.find(
        (a) =>
          a.aspectName &&
          a.aspectName.toLowerCase().trim() ===
            specAspect.aspectName.toLowerCase().trim()
      ) ??
      rawAspects?.[idx];

    const rawAwarded =
      typeof match?.awardedPoints === 'number' && Number.isFinite(match.awardedPoints)
        ? match.awardedPoints
        : 0;
    const awardedPoints = Math.max(0, Math.min(specAspect.maxPoints, rawAwarded));

    return {
      aspectId: specAspect.aspectId,
      aspectName: specAspect.aspectName,
      maxPoints: specAspect.maxPoints,
      awardedPoints,
      met: Boolean(match?.met ?? awardedPoints >= specAspect.maxPoints),
      evidence: typeof match?.evidence === 'string' ? match.evidence.trim() : '',
    };
  });
}

const ONES_ID = [
  'nol',
  'satu',
  'dua',
  'tiga',
  'empat',
  'lima',
  'enam',
  'tujuh',
  'delapan',
  'sembilan',
  'sepuluh',
  'sebelas',
];

export function numberToIndonesianWords(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n < 0) return `minus ${numberToIndonesianWords(Math.abs(n))}`;

  if (!Number.isInteger(n)) {
    const [wholeStr, decStr] = n.toFixed(1).replace(/\.0$/, '').split('.');
    if (!decStr) return numberToIndonesianWords(Number(wholeStr));
    return `${numberToIndonesianWords(Number(wholeStr))} koma ${decStr
      .split('')
      .map((d) => ONES_ID[Number(d)] ?? d)
      .join(' ')}`;
  }

  if (n < 12) return ONES_ID[n];
  if (n < 20) return `${ONES_ID[n - 10]} belas`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const rem = n % 10;
    return rem === 0
      ? `${ONES_ID[tens]} puluh`
      : `${ONES_ID[tens]} puluh ${ONES_ID[rem]}`;
  }
  if (n === 100) return 'seratus';
  if (n < 200) return `seratus ${numberToIndonesianWords(n - 100)}`;
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    const rem = n % 100;
    return rem === 0
      ? `${ONES_ID[hundreds]} ratus`
      : `${ONES_ID[hundreds]} ratus ${numberToIndonesianWords(rem)}`;
  }
  return String(n);
}

export function buildNarratorQuestionSpeech(
  questionNumber: QuestionNumber,
  question: QuestionGradeResult
): string {
  const spec = PHYSICS_QUESTIONS[questionNumber];
  const qNumWords = numberToIndonesianWords(questionNumber);

  if (question.score === null) {
    if (question.needsReview || question.conflictDetected) {
      return `Soal nomor ${qNumWords}, ${spec.narratorTopic}. Perlu diperiksa guru.`;
    }
    return `Soal nomor ${qNumWords}, ${spec.narratorTopic}. Belum dinilai.`;
  }

  const scoreWords = numberToIndonesianWords(question.score);
  const maxWords = numberToIndonesianWords(question.maxScore);
  const reviewSuffix =
    question.needsReview || question.conflictDetected
      ? ' Status perlu diperiksa.'
      : '';

  return `Soal nomor ${qNumWords}, ${spec.narratorTopic}. Mendapatkan ${scoreWords} dari ${maxWords} poin.${reviewSuffix}`;
}

export function buildNarratorSummarySpeech(record: StudentRecord): string {
  if (record.totalPoints === null || record.grade100 === null) {
    return 'Total nilai esai belum tersedia karena belum ada soal yang dinilai.';
  }
  const totalWords = numberToIndonesianWords(record.totalPoints);
  const gradeWords = numberToIndonesianWords(record.grade100);
  return `Total nilai esai adalah ${totalWords} dari empat puluh poin. Nilai skala seratus adalah ${gradeWords}.`;
}
