import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNarratorQuestionSpeech,
  buildNarratorSummarySpeech,
  calculateScale100,
  calculateTotalPoints,
  clampQuestionScore,
  createEmptyStudentRecord,
  deriveStudentOverallStatus,
  formatPdfScoreCell,
  numberToIndonesianWords,
  validatePhotoUploadBatch,
} from './scoring.ts';
import { ALL_STUDENTS, STUDENTS_BY_CLASS } from '../data/students.ts';

test('student database matches exact counts and order from PDF', () => {
  assert.equal(STUDENTS_BY_CLASS['X-1'].length, 42);
  assert.equal(STUDENTS_BY_CLASS['X-2'].length, 40);
  assert.equal(STUDENTS_BY_CLASS['X-3'].length, 40);
  assert.equal(STUDENTS_BY_CLASS['X-4'].length, 42);
  assert.equal(ALL_STUDENTS.length, 164);

  assert.equal(STUDENTS_BY_CLASS['X-1'][0].name, 'Adelia Giovani Tumanggor');
  assert.equal(STUDENTS_BY_CLASS['X-1'][1].name, 'Agung Setiawan Sitinjak');
  assert.equal(STUDENTS_BY_CLASS['X-1'][2].name, 'Aji Yosafat Sinuhaji');
  assert.equal(STUDENTS_BY_CLASS['X-4'][41].name, 'Gilbert Efraim Samosir');
});

test('scoring clamp and total points never exceed 40 and scale 100 matches PDF example', () => {
  assert.equal(clampQuestionScore(-3), 0);
  assert.equal(clampQuestionScore(12), 8);
  assert.equal(clampQuestionScore(6), 6);

  const total = calculateTotalPoints({
    1: { score: 6 },
    2: { score: 8 },
    3: { score: 6 },
    4: { score: 8 },
    5: { score: 6 },
  });
  assert.equal(total, 34);
  assert.equal(calculateScale100(total), 85);

  // Ungraded returns null, not 0
  const ungraded = calculateTotalPoints({
    1: { score: null },
    2: { score: null },
    3: { score: null },
    4: { score: null },
    5: { score: null },
  });
  assert.equal(ungraded, null);
  assert.equal(calculateScale100(ungraded), null);
  assert.equal(formatPdfScoreCell(null), '-');
  assert.equal(formatPdfScoreCell(0), '0');
  assert.equal(formatPdfScoreCell(8), '8');
});

test('photo upload quota strictly rejects 11th photo', () => {
  const okFirst = validatePhotoUploadBatch(0, 3);
  assert.equal(okFirst.allowed, true);
  assert.equal(okFirst.remainingSlots, 7);

  const okUpTo10 = validatePhotoUploadBatch(8, 2);
  assert.equal(okUpTo10.allowed, true);
  assert.equal(okUpTo10.remainingSlots, 0);

  const reject11th = validatePhotoUploadBatch(10, 1);
  assert.equal(reject11th.allowed, false);
  assert.match(reject11th.errorMessage ?? '', /10/);

  const rejectOverflowBatch = validatePhotoUploadBatch(7, 4);
  assert.equal(rejectOverflowBatch.allowed, false);
  assert.match(rejectOverflowBatch.errorMessage ?? '', /tersisa 3/);
});

test('Indonesian narrator text handles numbers and ungraded states accurately', () => {
  assert.equal(numberToIndonesianWords(34), 'tiga puluh empat');
  assert.equal(numberToIndonesianWords(85), 'delapan puluh lima');
  assert.equal(numberToIndonesianWords(100), 'seratus');

  const record = createEmptyStudentRecord(STUDENTS_BY_CLASS['X-1'][0]);
  assert.equal(
    buildNarratorQuestionSpeech(1, record.questions[1]),
    'Soal nomor satu, variabel eksperimen. Belum dinilai.'
  );

  record.questions[1].score = 6;
  record.questions[1].recognized = true;
  record.questions[1].indicator = 'HIJAU';
  assert.equal(
    buildNarratorQuestionSpeech(1, record.questions[1]),
    'Soal nomor satu, variabel eksperimen. Mendapatkan enam dari delapan poin.'
  );

  record.totalPoints = 34;
  record.grade100 = 85;
  assert.equal(
    buildNarratorSummarySpeech(record),
    'Total nilai esai adalah tiga puluh empat dari empat puluh poin. Nilai skala seratus adalah delapan puluh lima.'
  );
});

test('deriveStudentOverallStatus reflects upload and review state accurately', () => {
  const record = createEmptyStudentRecord(STUDENTS_BY_CLASS['X-1'][0]);
  assert.equal(deriveStudentOverallStatus(record.photos, record.questions), 'BELUM DIUPLOAD');

  const offlineRecord = createEmptyStudentRecord(STUDENTS_BY_CLASS['X-1'][0]);
  offlineRecord.photos.push({
    id: 'offline_1',
    studentId: offlineRecord.student.id,
    fileName: 'hal1.jpg',
    mimeType: 'image/jpeg',
    imageUrl: 'blob:offline',
    isOfflinePending: true,
    uploadedAt: '2026-01-01T00:00:00Z',
    status: 'Menunggu Koneksi',
    detectedQuestions: [],
    unreadable: false,
    fragments: [],
  });
  assert.equal(
    deriveStudentOverallStatus(offlineRecord.photos, offlineRecord.questions),
    'MENUNGGU KONEKSI'
  );
});

import { aggregateFragmentsByQuestion } from './mergeFragments.ts';
import type { PhotoSubmission } from '../types/grading.ts';

test('aggregateFragmentsByQuestion merges continuations and detects non-continuation conflicts', () => {
  const photos: PhotoSubmission[] = [
    {
      id: 'p1',
      studentId: 'X-1-01',
      fileName: 'hal1.jpg',
      mimeType: 'image/jpeg',
      imageUrl: '/api/uploads/X-1-01/p1.jpg',
      uploadedAt: '2026-01-01T00:00:00Z',
      status: 'Berhasil',
      detectedQuestions: [1, 2],
      unreadable: false,
      fragments: [
        {
          photoId: 'p1',
          photoFileName: 'hal1.jpg',
          questionNumber: 1,
          ocrText: 'Variabel bebas = luas parasut',
          isContinuation: false,
          unreadable: false,
          confidenceNote: '',
        },
        {
          photoId: 'p1',
          photoFileName: 'hal1.jpg',
          questionNumber: 2,
          ocrText: '[v] = LT^-1, [rho] = ML^-3',
          isContinuation: false,
          unreadable: false,
          confidenceNote: '',
        },
      ],
    },
    {
      id: 'p2',
      studentId: 'X-1-01',
      fileName: 'hal2.jpg',
      mimeType: 'image/jpeg',
      imageUrl: '/api/uploads/X-1-01/p2.jpg',
      uploadedAt: '2026-01-01T00:01:00Z',
      status: 'Berhasil',
      detectedQuestions: [1, 2],
      unreadable: false,
      fragments: [
        {
          photoId: 'p2',
          photoFileName: 'hal2.jpg',
          questionNumber: 2,
          ocrText: 'x = 1/2, y = -1/2, v = k akar(B/rho)',
          isContinuation: true,
          unreadable: false,
          confidenceNote: '',
        },
        {
          photoId: 'p2',
          photoFileName: 'hal2.jpg',
          questionNumber: 1,
          ocrText: 'Variabel bebas = pengulangan 3 kali',
          isContinuation: false,
          unreadable: false,
          confidenceNote: '',
        },
      ],
    },
  ];

  const agg = aggregateFragmentsByQuestion(photos);
  // Q2 should merge cleanly without conflict because p2 has isContinuation: true
  assert.equal(agg[2].conflictDetected, false);
  assert.match(agg[2].combinedOcrText, /\[v\] = LT\^-1/);
  assert.match(agg[2].combinedOcrText, /v = k akar\(B\/rho\)/);

  // Q1 appears independently (isContinuation: false) in both p1 and p2 -> conflictDetected!
  assert.equal(agg[1].conflictDetected, true);
  assert.deepEqual(agg[1].conflictPhotoIds, ['p1', 'p2']);
});

