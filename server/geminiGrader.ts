import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  GENERAL_GRADING_PRINCIPLES,
  PHYSICS_QUESTIONS,
} from '../src/data/physicsRubric.ts';
import type {
  ExtractedFragment,
  QuestionNumber,
  ReviewIndicator,
  RubricAspectScore,
} from '../src/types/grading.ts';
import {
  clampQuestionScore,
  normalizeAspectsForQuestion,
} from '../src/utils/scoring.ts';
import { getGeminiApiKey } from './env.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum tersedia di server. Silakan periksa konfigurasi Environment Variables / Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('UNAVAILABLE');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastErr;
}

export interface PhotoOcrResult {
  isReadable: boolean;
  unreadableReason: string;
  ocrSummary: string;
  fragments: ExtractedFragment[];
}

export async function extractHandwritingFromPhoto(
  imageBuffer: Buffer,
  mimeType: string,
  photoId: string,
  photoFileName: string
): Promise<PhotoOcrResult> {
  const ai = getGeminiClient();
  const base64Data = imageBuffer.toString('base64');

  const prompt = `Anda adalah mesin OCR Fisika Kelas X berpresisi tinggi.
Tugas Anda adalah membaca foto lembar jawaban esai tulisan tangan siswa untuk 5 soal Fisika berikut:
- Soal 1: Variabel Eksperimen Parasut (variabel bebas luas parasut A, variabel terikat waktu jatuh t, variabel kontrol massa 20 g, tinggi 2,5 m, dll.)
- Soal 2: Analisis Dimensi Cepat Rambat Gelombang (v = k * B^x * rho^y, dimensi [v]=LT^-1, [rho]=ML^-3, [B]=ML^-1T^-2, x=1/2, y=-1/2, v = k akar(B/rho), satuan Pa / kg m^-1 s^-2)
- Soal 3: Jangka Sorong, Ketidakpastian, dan Diameter Dalam (skala utama 4,1 cm = 41,0 mm, nonius ke-6 = 0,30 mm, D_luar = 41,30 mm, delta_x = +-0,025 mm, t = 2,45 mm, D_dalam = 36,40 mm = 3,640 cm)
- Soal 4: Persamaan Posisi Dua Kereta (x_A(t) = 18t, x_B(t) = 1200 - 12t)
- Soal 5: Jarak Henti Mobil AEB (s_reaksi = 18 m, s_rem = 75 m, s_total = 93 m, aman karena 93 m < 95 m, margin keselamatan 2 m)

ATURAN MUTLAK PEMBACAAN OCR:
1. Lakukan koreksi orientasi secara mental jika foto miring atau terbalik, fokus pada area tulisan jawaban siswa.
2. Transkripsikan seluruh tulisan tangan siswa, angka, tanda koma/titik desimal, satuan, simbol matematika, pangkat, akar, pecahan, dan langkah perhitungan secara APA ADANYA.
3. JANGAN PERNAH mengubah angka, tanda negatif, satuan, atau rumus yang ditulis siswa agar sesuai kunci jawaban. Jika siswa salah hitung atau salah angka, tuliskan angka salah yang benar-benar ditulis siswa!
4. Identifikasi nomor soal (1 sampai 5) secara otomatis dari nomor yang tertulis atau konteks topik jawaban jika nomor terpotong.
5. Jika nomor soal sama sekali tidak bisa dikenali atau tidak cocok dengan soal 1-5, isi questionNumber = 0.
6. Jika suatu bagian tulisan tampak merupakan lanjutan perhitungan dari halaman sebelumnya (misalnya langsung meneruskan substitusi atau kesimpulan tanpa menulis ulang judul soal), set isContinuation = true.
7. Jika foto buram parah, gelap, terpotong habis, kosong, atau tulisan tangan tidak dapat dibaca, set isReadable = false (atau unreadable = true pada fragmen terkait) dan jelaskan alasannya. JANGAN mengarang teks OCR.`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        systemInstruction:
          'Kembalikan hanya JSON valid sesuai skema. Gunakan Bahasa Indonesia untuk ringkasan dan catatan.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isReadable: {
              type: Type.BOOLEAN,
              description: 'Apakah tulisan pada foto dapat dibaca dengan cukup jelas.',
            },
            unreadableReason: {
              type: Type.STRING,
              description: 'Alasan jika foto tidak terbaca (kosong jika terbaca).',
            },
            ocrSummary: {
              type: Type.STRING,
              description: 'Ringkasan singkat isi lembar jawaban yang ditemukan di foto ini.',
            },
            detectedAnswers: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionNumber: {
                    type: Type.INTEGER,
                    description: 'Nomor soal 1-5, atau 0 jika nomor soal tidak dapat dikenali.',
                  },
                  isContinuation: {
                    type: Type.BOOLEAN,
                    description: 'True jika ini merupakan lanjutan jawaban dari foto sebelumnya.',
                  },
                  ocrText: {
                    type: Type.STRING,
                    description: 'Hasil transkripsi tulisan tangan siswa apa adanya termasuk rumus dan satuan.',
                  },
                  unreadable: {
                    type: Type.BOOLEAN,
                    description: 'True jika bagian jawaban ini tidak terbaca.',
                  },
                  confidenceNote: {
                    type: Type.STRING,
                    description: 'Catatan kejelasan tulisan atau hal yang perlu diperhatikan guru.',
                  },
                },
                required: [
                  'questionNumber',
                  'isContinuation',
                  'ocrText',
                  'unreadable',
                  'confidenceNote',
                ],
              },
            },
          },
          required: ['isReadable', 'unreadableReason', 'ocrSummary', 'detectedAnswers'],
        },
      },
    })
  );

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    isReadable?: boolean;
    unreadableReason?: string;
    ocrSummary?: string;
    detectedAnswers?: Array<{
      questionNumber?: number;
      isContinuation?: boolean;
      ocrText?: string;
      unreadable?: boolean;
      confidenceNote?: string;
    }>;
  };

  const isReadable = Boolean(parsed.isReadable);
  const rawAnswers = Array.isArray(parsed.detectedAnswers)
    ? parsed.detectedAnswers
    : [];

  const fragments: ExtractedFragment[] = rawAnswers.map((ans) => {
    const qRaw = Number(ans.questionNumber);
    const qNum: QuestionNumber | null =
      qRaw === 1 || qRaw === 2 || qRaw === 3 || qRaw === 4 || qRaw === 5
        ? qRaw
        : null;
    const isUnreadable = Boolean(ans.unreadable) || !isReadable;
    return {
      photoId,
      photoFileName,
      questionNumber: qNum,
      ocrText:
        isUnreadable && !(ans.ocrText ?? '').trim()
          ? 'TULISAN TIDAK TERBACA'
          : (ans.ocrText ?? '').trim(),
      isContinuation: Boolean(ans.isContinuation),
      unreadable: isUnreadable,
      confidenceNote: (ans.confidenceNote ?? '').trim(),
    };
  });

  if (fragments.length === 0) {
    fragments.push({
      photoId,
      photoFileName,
      questionNumber: null,
      ocrText: isReadable
        ? 'Tidak ditemukan jawaban esai Fisika nomor 1-5 yang teridentifikasi pada foto.'
        : 'TULISAN TIDAK TERBACA',
      isContinuation: false,
      unreadable: true,
      confidenceNote:
        parsed.unreadableReason ||
        'Nomor soal tidak dikenali atau tulisan tidak terbaca.',
    });
  }

  return {
    isReadable,
    unreadableReason: (parsed.unreadableReason ?? '').trim(),
    ocrSummary: (parsed.ocrSummary ?? '').trim(),
    fragments,
  };
}

export interface RubricEvaluationResult {
  score: number;
  aspects: RubricAspectScore[];
  reasoning: string;
  indicator: ReviewIndicator;
  needsReview: boolean;
}

export async function gradeQuestionWithRubric(
  questionNumber: QuestionNumber,
  combinedOcrText: string,
  hasUnreadableFragment: boolean
): Promise<RubricEvaluationResult> {
  const spec = PHYSICS_QUESTIONS[questionNumber];

  if (!combinedOcrText.trim() || combinedOcrText.trim() === 'TULISAN TIDAK TERBACA') {
    return {
      score: 0,
      aspects: normalizeAspectsForQuestion(questionNumber, []),
      reasoning:
        hasUnreadableFragment
          ? 'TULISAN TIDAK TERBACA. Guru perlu memeriksa foto asli secara langsung.'
          : 'Tidak ada jawaban substantif yang ditemukan untuk soal ini.',
      indicator: 'MERAH',
      needsReview: true,
    };
  }

  const ai = getGeminiClient();

  const aspectsPrompt = spec.aspects
    .map(
      (a) =>
        `- aspectId: "${a.aspectId}" | ${a.aspectName} (Maks ${a.maxPoints} poin): ${a.criteria}`
    )
    .join('\n');

  const prompt = `Anda adalah Guru Fisika SMA Kelas X yang menilai jawaban esai siswa secara objektif berdasarkan Pedoman Penskoran resmi.

SOAL NOMOR ${questionNumber} — ${spec.topic} (Skor Maksimal: 8 poin):
${spec.questionText}

KUNCI JAWABAN & PEMBAHASAN:
${spec.solutionSummary}

CATATAN KOREKSI KHUSUS:
${spec.correctionNotes}

RINCIAN ASPEK RUBRIK:
${aspectsPrompt}

${GENERAL_GRADING_PRINCIPLES}

HASIL OCR JAWABAN SISWA:
"""
${combinedOcrText}
"""
${hasUnreadableFragment ? '\nPERINGATAN: Sebagian fragmen tulisan pada foto ditandai kurang jelas / tidak terbaca.' : ''}

Tugas Anda:
1. Nilai setiap aspek rubrik berdasarkan bukti nyata pada hasil OCR jawaban siswa.
2. Terapkan prinsip: Jika jawaban akhir benar dan siswa menunjukkan sekurang-kurangnya langkah awal relevan (rumus/konsep/substitusi), berikan skor penuh 8 poin (semua aspek terpenuhi).
3. Berikan skor 2 poin bila terdapat usaha substantif relevan walau belum tepat, tetapi JANGAN beri 2 poin jika siswa hanya menyalin ulang teks soal tanpa konsep/hitungan.
4. Tentukan indicator:
   - "HIJAU": tulisan terbaca jelas dan penilaian sesuai rubrik tanpa keraguan.
   - "KUNING": ada bagian yang meragukan, tulisan kurang jelas, atau perlu konfirmasi guru.
   - "MERAH": tulisan tidak terbaca atau gagal diperiksa.`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'Kembalikan hanya JSON valid sesuai skema. Pastikan total skor antara 0 sampai 8.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aspects: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  aspectId: { type: Type.STRING },
                  aspectName: { type: Type.STRING },
                  awardedPoints: { type: Type.NUMBER },
                  met: { type: Type.BOOLEAN },
                  evidence: { type: Type.STRING },
                },
                required: [
                  'aspectId',
                  'aspectName',
                  'awardedPoints',
                  'met',
                  'evidence',
                ],
              },
            },
            finalScore: {
              type: Type.NUMBER,
              description: 'Total skor soal ini (0 sampai 8).',
            },
            reasoning: {
              type: Type.STRING,
              description: 'Alasan singkat dan jelas pemberian skor dalam Bahasa Indonesia.',
            },
            indicator: {
              type: Type.STRING,
              description: 'HIJAU, KUNING, atau MERAH.',
            },
            needsReview: {
              type: Type.BOOLEAN,
              description: 'True jika guru perlu meninjau ulang jawaban ini.',
            },
          },
          required: ['aspects', 'finalScore', 'reasoning', 'indicator', 'needsReview'],
        },
      },
    })
  );

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    aspects?: Array<Partial<RubricAspectScore>>;
    finalScore?: number;
    reasoning?: string;
    indicator?: string;
    needsReview?: boolean;
  };

  const normalizedAspects = normalizeAspectsForQuestion(
    questionNumber,
    parsed.aspects
  );
  const aspectsSum = normalizedAspects.reduce((acc, a) => acc + a.awardedPoints, 0);
  const candidateScore =
    typeof parsed.finalScore === 'number' && Number.isFinite(parsed.finalScore)
      ? parsed.finalScore
      : aspectsSum;

  const finalScore = clampQuestionScore(candidateScore);

  let indicator: ReviewIndicator = 'HIJAU';
  if (parsed.indicator === 'MERAH' || hasUnreadableFragment) {
    indicator = hasUnreadableFragment && finalScore === 0 ? 'MERAH' : 'KUNING';
  }
  if (parsed.indicator === 'KUNING') {
    indicator = 'KUNING';
  } else if (parsed.indicator === 'MERAH') {
    indicator = 'MERAH';
  }

  const needsReview =
    Boolean(parsed.needsReview) ||
    hasUnreadableFragment ||
    indicator !== 'HIJAU';

  return {
    score: finalScore,
    aspects: normalizedAspects,
    reasoning:
      (parsed.reasoning ?? '').trim() ||
      `Skor ${finalScore}/8 diberikan berdasarkan kecocokan aspek rubrik Soal ${questionNumber}.`,
    indicator,
    needsReview,
  };
}
