import { PHYSICS_QUESTIONS, QUESTION_NUMBERS } from '../src/data/physicsRubric.ts';
import { STUDENT_BY_ID } from '../src/data/students.ts';
import type {
  PhotoSubmission,
  QuestionNumber,
  StudentRecord,
} from '../src/types/grading.ts';
import { aggregateFragmentsByQuestion } from '../src/utils/mergeFragments.ts';
import {
  calculateScale100,
  calculateTotalPoints,
  clampQuestionScore,
  createEmptyQuestionResult,
  deriveStudentOverallStatus,
  MAX_PHOTOS_PER_STUDENT,
  validatePhotoUploadBatch,
} from '../src/utils/scoring.ts';
import {
  appendActivityLog,
  deleteAllStudentPhotosFromDisk,
  deletePhotoFromDisk,
  enqueueSyncItem,
  loadDatabase,
  saveDatabase,
  savePhotoBufferToDisk,
} from './db.ts';
import {
  extractHandwritingFromPhoto,
  gradeQuestionWithRubric,
} from './geminiGrader.ts';
import {
  deleteDriveFile,
  trashAllDrivePhotosForStudent,
  updateDriveFileMetadata,
} from './googleDriveService.ts';

async function recomputeStudentQuestions(
  record: StudentRecord,
  affectedQuestions?: Set<QuestionNumber>
): Promise<void> {
  const agg = aggregateFragmentsByQuestion(record.photos);

  await Promise.all(
    QUESTION_NUMBERS.map(async (qNum) => {
      const existingQ = record.questions[qNum] ?? createEmptyQuestionResult(qNum);
      const qAgg = agg[qNum];

      if (qAgg.fragments.length === 0) {
        if (existingQ.manualEdit) {
          return;
        }
        record.questions[qNum] = createEmptyQuestionResult(qNum);
        return;
      }

      const resolvedPhotoId =
        existingQ.conflictResolvedPhotoId &&
        qAgg.sourcePhotoIds.includes(existingQ.conflictResolvedPhotoId)
          ? existingQ.conflictResolvedPhotoId
          : undefined;

      if (qAgg.conflictDetected && !resolvedPhotoId) {
        const conflictOptions = await Promise.all(
          qAgg.sourcePhotoIds.map(async (pId) => {
            const photoFrags = qAgg.fragments.filter((f) => f.photoId === pId);
            const photoText = photoFrags.map((f) => f.ocrText).join('\n').trim();
            const photoName = photoFrags[0]?.photoFileName ?? pId;
            const existingOpt = existingQ.conflictOptions?.find(
              (opt) => opt.photoId === pId
            );
            if (existingOpt && existingOpt.ocrText === photoText) {
              return existingOpt;
            }
            try {
              const evalRes = await gradeQuestionWithRubric(
                qNum,
                photoText,
                photoFrags.some((f) => f.unreadable)
              );
              return {
                photoId: pId,
                photoFileName: photoName,
                ocrText: photoText,
                proposedScore: evalRes.score,
                reasoning: evalRes.reasoning,
              };
            } catch {
              return {
                photoId: pId,
                photoFileName: photoName,
                ocrText: photoText,
                proposedScore: 0,
                reasoning:
                  'Gagal menilai otomatis opsi foto ini; silakan tinjau manual.',
              };
            }
          })
        );

        record.questions[qNum] = {
          ...existingQ,
          recognized: true,
          ocrText: qAgg.combinedOcrText,
          sourcePhotoIds: qAgg.sourcePhotoIds,
          conflictDetected: true,
          conflictPhotoIds: qAgg.conflictPhotoIds,
          conflictOptions,
          indicator: 'KUNING',
          needsReview: true,
          reasoning:
            existingQ.reasoning ||
            'Ditemukan jawaban berbeda untuk nomor soal yang sama pada lebih dari satu foto. Pilih foto yang benar atau gabungkan sebelum finalisasi.',
        };
        return;
      }

      const effectiveFragments = resolvedPhotoId
        ? qAgg.fragments.filter((f) => f.photoId === resolvedPhotoId)
        : qAgg.fragments;
      const effectiveOcrText = effectiveFragments
        .map((f, idx) =>
          resolvedPhotoId || idx === 0
            ? `[${f.photoFileName}]\n${f.ocrText}`
            : `[Lanjutan ${f.photoFileName}]\n${f.ocrText}`
        )
        .join('\n\n')
        .trim();

      const shouldRegrade =
        !affectedQuestions ||
        affectedQuestions.has(qNum) ||
        existingQ.ocrText !== effectiveOcrText ||
        existingQ.score === null;

      if (!shouldRegrade) {
        return;
      }

      const evalRes = await gradeQuestionWithRubric(
        qNum,
        effectiveOcrText,
        effectiveFragments.some((f) => f.unreadable)
      );

      const finalScore = existingQ.manualEdit ? existingQ.score : evalRes.score;

      record.questions[qNum] = {
        questionNumber: qNum,
        topic: PHYSICS_QUESTIONS[qNum].topic,
        recognized: true,
        ocrText: effectiveOcrText,
        aspects: evalRes.aspects,
        aiScore: evalRes.score,
        score: finalScore,
        maxScore: 8,
        reasoning: evalRes.reasoning,
        indicator: evalRes.indicator,
        needsReview: evalRes.needsReview,
        sourcePhotoIds: resolvedPhotoId ? [resolvedPhotoId] : qAgg.sourcePhotoIds,
        conflictDetected: false,
        conflictPhotoIds: [],
        conflictResolvedPhotoId: resolvedPhotoId,
        manualEdit: existingQ.manualEdit,
        editHistory: existingQ.editHistory ?? [],
      };
    })
  );

  for (const photo of record.photos) {
    if (
      photo.status === 'Menunggu' ||
      photo.status === 'Menunggu Koneksi' ||
      photo.status === 'Sedang Diproses'
    ) {
      continue;
    }
    const hasUnrecognized = photo.fragments.some((f) => f.questionNumber === null);
    if (photo.unreadable || hasUnrecognized) {
      photo.status = 'Perlu Diperiksa';
    } else {
      photo.status = 'Berhasil';
    }
  }

  record.totalPoints = calculateTotalPoints(record.questions);
  record.grade100 = calculateScale100(record.totalPoints);
  record.status = deriveStudentOverallStatus(record.photos, record.questions);
  record.version = (record.version ?? 1) + 1;
  record.lastUpdatedAt = new Date().toISOString();
}

export async function processUploadedPhotoForStudent(params: {
  studentId: string;
  photoId?: string;
  idempotencyKey?: string;
  fileName: string;
  mimeType: string;
  imageBuffer: Buffer;
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderPath?: string;
  accessToken?: string | null;
}): Promise<{ record: StudentRecord; photo: PhotoSubmission }> {
  const {
    studentId,
    photoId: providedPhotoId,
    idempotencyKey,
    fileName,
    mimeType,
    imageBuffer,
    driveFileId,
    driveWebViewLink,
    driveFolderPath,
    accessToken,
  } = params;

  const student = STUDENT_BY_ID[studentId];
  if (!student) {
    throw new Error('Identitas murid tidak ditemukan dalam database.');
  }

  const db = await loadDatabase();
  const record = db.students[studentId];

  // Idempotent guard against duplicate photo processing
  if (idempotencyKey) {
    const existingPhoto = record.photos.find(
      (p) => p.idempotencyKey === idempotencyKey
    );
    if (existingPhoto) {
      return { record, photo: existingPhoto };
    }
  }

  const quota = validatePhotoUploadBatch(
    record.photos.length,
    1,
    MAX_PHOTOS_PER_STUDENT
  );
  if (!quota.allowed) {
    throw new Error(quota.errorMessage ?? 'Batas maksimal 10 foto tercapai.');
  }

  const photoId =
    providedPhotoId ||
    `foto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const saved = savePhotoBufferToDisk(studentId, photoId, mimeType, imageBuffer);

  const photo: PhotoSubmission = {
    id: photoId,
    studentId,
    fileName,
    mimeType,
    imageUrl: driveFileId
      ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w1200`
      : saved.relativeUrl,
    driveFileId,
    driveWebViewLink,
    driveFolderPath,
    idempotencyKey,
    uploadedAt: new Date().toISOString(),
    status: 'Sedang Diproses',
    detectedQuestions: [],
    unreadable: false,
    fragments: [],
  };

  record.photos.push(photo);
  record.status = deriveStudentOverallStatus(record.photos, record.questions);
  record.lastUpdatedAt = new Date().toISOString();
  appendActivityLog(db, {
    action: 'UPLOAD_FOTO',
    studentId,
    studentName: student.name,
    classCode: student.classCode,
    detail: `Mengunggah foto "${fileName}" (foto ke-${record.photos.length}/10)${
      driveFileId ? ' · Tersimpan di Google Drive' : ''
    }.`,
  });
  await saveDatabase(db);

  try {
    const ocrResult = await extractHandwritingFromPhoto(
      imageBuffer,
      mimeType,
      photoId,
      fileName
    );

    photo.fragments = ocrResult.fragments;
    photo.ocrSummary = ocrResult.ocrSummary;
    photo.unreadable =
      !ocrResult.isReadable ||
      ocrResult.fragments.every((f) => f.unreadable) ||
      ocrResult.fragments.some((f) => f.questionNumber === null);
    photo.detectedQuestions = Array.from(
      new Set(
        ocrResult.fragments
          .map((f) => f.questionNumber)
          .filter((q): q is QuestionNumber => q !== null)
      )
    );
    photo.processedAt = new Date().toISOString();
    photo.status = photo.unreadable ? 'Perlu Diperiksa' : 'Berhasil';
    if (ocrResult.unreadableReason) {
      photo.errorMessage = ocrResult.unreadableReason;
    }

    const affected = new Set<QuestionNumber>(photo.detectedQuestions);
    await recomputeStudentQuestions(record, affected);

    // Update Google Drive file metadata with OCR & Grading status if available
    if (accessToken && driveFileId) {
      try {
        await updateDriveFileMetadata({
          accessToken,
          fileId: driveFileId,
          ocrStatus: photo.status,
          gradingStatus: record.status,
        });
      } catch {
        // Non-blocking metadata update
      }
    }

    appendActivityLog(db, {
      action: 'SCAN_AI',
      studentId,
      studentName: student.name,
      classCode: student.classCode,
      detail: `OCR & penilaian AI selesai untuk "${fileName}" (Soal terdeteksi: ${
        photo.detectedQuestions.length > 0
          ? photo.detectedQuestions.join(', ')
          : 'Tidak dikenali'
      }). Total sementara: ${record.totalPoints ?? '-'} / 40.`,
    });
    enqueueSyncItem(db, {
      type: 'UPSERT_STUDENT',
      idempotencyKey,
      studentId,
      classCode: student.classCode,
    });
    await saveDatabase(db);

    return { record, photo };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    photo.status = 'Perlu Diperiksa';
    photo.unreadable = true;
    photo.errorMessage = errMsg;
    photo.processedAt = new Date().toISOString();
    record.status = deriveStudentOverallStatus(record.photos, record.questions);
    record.lastUpdatedAt = new Date().toISOString();
    await saveDatabase(db);
    throw err;
  }
}

export async function removePhotoFromStudent(
  studentId: string,
  photoId: string,
  accessToken?: string | null
): Promise<StudentRecord> {
  const db = await loadDatabase();
  const record = db.students[studentId];
  if (!record) throw new Error('Murid tidak ditemukan.');

  const idx = record.photos.findIndex((p) => p.id === photoId);
  if (idx === -1) throw new Error('Foto tidak ditemukan.');

  const removed = record.photos[idx];
  record.photos.splice(idx, 1);
  deletePhotoFromDisk(studentId, removed.imageUrl);

  if (accessToken && removed.driveFileId) {
    try {
      await deleteDriveFile(accessToken, removed.driveFileId);
    } catch {
      // Best-effort Drive cleanup
    }
  }

  for (const qNum of QUESTION_NUMBERS) {
    if (record.questions[qNum].conflictResolvedPhotoId === photoId) {
      record.questions[qNum].conflictResolvedPhotoId = undefined;
    }
  }

  await recomputeStudentQuestions(record);

  appendActivityLog(db, {
    action: 'HAPUS_FOTO',
    studentId,
    studentName: record.student.name,
    classCode: record.student.classCode,
    detail: `Menghapus foto "${removed.fileName}". Sisa foto: ${record.photos.length}/10.`,
  });
  enqueueSyncItem(db, {
    type: 'UPSERT_STUDENT',
    studentId,
    classCode: record.student.classCode,
  });
  await saveDatabase(db);
  return record;
}

export async function editStudentQuestionScore(params: {
  studentId: string;
  questionNumber: QuestionNumber;
  newScore: number;
  note?: string;
}): Promise<StudentRecord> {
  const { studentId, questionNumber, newScore, note } = params;
  const db = await loadDatabase();
  const record = db.students[studentId];
  if (!record) throw new Error('Murid tidak ditemukan.');

  const q = record.questions[questionNumber];
  const clamped = clampQuestionScore(newScore);
  const previousScore = q.score;
  const previousAiScore = q.aiScore ?? clamped;

  const editEntry = {
    timestamp: new Date().toISOString(),
    previousAiScore,
    previousScore,
    newScore: clamped,
    note: (note ?? '').trim() || 'Koreksi manual oleh guru',
  };

  q.score = clamped;
  q.manualEdit = editEntry;
  q.editHistory = [editEntry, ...(q.editHistory ?? [])];
  q.needsReview = false;
  q.indicator = 'HIJAU';
  if (!q.recognized) {
    q.recognized = true;
  }

  record.totalPoints = calculateTotalPoints(record.questions);
  record.grade100 = calculateScale100(record.totalPoints);
  record.status = deriveStudentOverallStatus(record.photos, record.questions);
  record.version = (record.version ?? 1) + 1;
  record.lastUpdatedAt = new Date().toISOString();

  appendActivityLog(db, {
    action: 'EDIT_NILAI',
    studentId,
    studentName: record.student.name,
    classCode: record.student.classCode,
    detail: `Ubah skor Soal ${questionNumber}: ${previousScore ?? '-'} → ${clamped}/8 (${editEntry.note}).`,
  });
  enqueueSyncItem(db, {
    type: 'UPSERT_STUDENT',
    studentId,
    classCode: record.student.classCode,
  });
  await saveDatabase(db);
  return record;
}

export async function resolveQuestionConflict(params: {
  studentId: string;
  questionNumber: QuestionNumber;
  chosenPhotoId: string;
}): Promise<StudentRecord> {
  const { studentId, questionNumber, chosenPhotoId } = params;
  const db = await loadDatabase();
  const record = db.students[studentId];
  if (!record) throw new Error('Murid tidak ditemukan.');

  const q = record.questions[questionNumber];
  if (chosenPhotoId === 'MERGE_ALL') {
    for (const photo of record.photos) {
      let firstSeen = false;
      for (const frag of photo.fragments) {
        if (frag.questionNumber === questionNumber) {
          if (firstSeen || photo.id !== record.photos[0]?.id) {
            frag.isContinuation = true;
          }
          firstSeen = true;
        }
      }
    }
    q.conflictResolvedPhotoId = undefined;
    q.conflictDetected = false;
    q.conflictPhotoIds = [];
  } else {
    q.conflictResolvedPhotoId = chosenPhotoId;
    q.conflictDetected = false;
    q.conflictPhotoIds = [];
  }

  await recomputeStudentQuestions(record, new Set([questionNumber]));

  appendActivityLog(db, {
    action: 'KONFLIK_SELESAI',
    studentId,
    studentName: record.student.name,
    classCode: record.student.classCode,
    detail: `Menyelesaikan konflik jawaban Soal ${questionNumber} (${
      chosenPhotoId === 'MERGE_ALL' ? 'Gabungkan foto' : `Pilih foto ${chosenPhotoId}`
    }).`,
  });
  enqueueSyncItem(db, {
    type: 'UPSERT_STUDENT',
    studentId,
    classCode: record.student.classCode,
  });
  await saveDatabase(db);
  return record;
}

export async function resetStudentRecord(
  studentId: string,
  accessToken?: string | null
): Promise<StudentRecord> {
  const db = await loadDatabase();
  const record = db.students[studentId];
  if (!record) throw new Error('Murid tidak ditemukan.');

  const student = record.student;
  const prevVersion = record.version ?? 1;
  deleteAllStudentPhotosFromDisk(studentId);

  let driveDeletedCount = 0;
  if (accessToken) {
    try {
      driveDeletedCount = await trashAllDrivePhotosForStudent(
        accessToken,
        studentId
      );
    } catch {
      // Best-effort Drive cleanup
    }
  }

  const fresh: StudentRecord = {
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
    version: prevVersion + 1,
    lastUpdatedAt: new Date().toISOString(),
    sheetsSyncedAt: null,
  };

  db.students[studentId] = fresh;
  appendActivityLog(db, {
    action: 'RESET_MURID',
    studentId,
    studentName: student.name,
    classCode: student.classCode,
    detail: `Reset foto, hasil OCR, dan seluruh nilai esai untuk ${student.name} (${student.classCode})${
      driveDeletedCount > 0 ? ` · ${driveDeletedCount} file Drive dipindahkan ke sampah` : ''
    }.`,
  });
  enqueueSyncItem(db, {
    type: 'RESET_STUDENT',
    studentId,
    classCode: student.classCode,
  });
  await saveDatabase(db);
  return fresh;
}
