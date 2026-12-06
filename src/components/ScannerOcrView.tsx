import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { PHYSICS_QUESTIONS, QUESTION_NUMBERS } from '../data/physicsRubric.ts';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../data/students.ts';
import type {
  ClassCode,
  PhotoSubmission,
  QuestionNumber,
  ReviewIndicator,
  StudentRecord,
} from '../types/grading.ts';
import { aggregateFragmentsByQuestion } from '../utils/mergeFragments.ts';
import {
  prepareExamPhotoForOcr,
  type PreparedExamPhoto,
} from '../utils/imageEnhance.ts';
import {
  formatPdfScoreCell,
  MAX_PHOTOS_PER_STUDENT,
  validatePhotoUploadBatch,
} from '../utils/scoring.ts';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { ConfirmModal } from './ConfirmModal.tsx';

interface LocalQueuedPhoto {
  localId: string;
  fileName: string;
  previewUrl: string;
  status: 'Menunggu' | 'Sedang Diproses' | 'Gagal';
  errorMessage?: string;
}

interface ScannerOcrViewProps {
  students: Record<string, StudentRecord>;
  selectedClass: ClassCode;
  selectedStudentId: string;
  isOnline: boolean;
  onSelectClass: (classCode: ClassCode) => void;
  onSelectStudent: (studentId: string) => void;
  onUploadPhoto: (
    studentId: string,
    payload: PreparedExamPhoto
  ) => Promise<void>;
  onDeletePhoto: (studentId: string, photoId: string) => Promise<void>;
  onEditScore: (
    studentId: string,
    questionNumber: QuestionNumber,
    newScore: number,
    note: string
  ) => Promise<void>;
  onResolveConflict: (
    studentId: string,
    questionNumber: QuestionNumber,
    chosenPhotoId: string
  ) => Promise<void>;
  onResetStudent: (studentId: string) => Promise<void>;
}

export const ScannerOcrView: React.FC<ScannerOcrViewProps> = ({
  students,
  selectedClass,
  selectedStudentId,
  isOnline,
  onSelectClass,
  onSelectStudent,
  onUploadPhoto,
  onDeletePhoto,
  onEditScore,
  onResolveConflict,
  onResetStudent,
}) => {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [studentQuery, setStudentQuery] = useState('');
  const [localQueue, setLocalQueue] = useState<LocalQueuedPhoto[]>([]);
  const [uploadAlert, setUploadAlert] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    title: string;
  } | null>(null);

  // Edit score state
  const [editingQuestion, setEditingQuestion] = useState<QuestionNumber | null>(
    null
  );
  const [editScoreValue, setEditScoreValue] = useState<string>('0');
  const [editNoteValue, setEditNoteValue] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset / delete confirmation state
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [photoToDelete, setPhotoToDelete] = useState<PhotoSubmission | null>(
    null
  );
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [conflictBusyQ, setConflictBusyQ] = useState<QuestionNumber | null>(
    null
  );

  const classRoster = STUDENTS_BY_CLASS[selectedClass];
  const filteredRoster = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return classRoster;
    return classRoster.filter(
      (s) =>
        s.name.toLowerCase().includes(q) || String(s.no).includes(q)
    );
  }, [classRoster, studentQuery]);

  const activeRecord =
    students[selectedStudentId] ?? students[classRoster[0].id];
  const activeStudent = activeRecord.student;

  const activeLocalQueue = localQueue;
  const totalUsedSlots =
    activeRecord.photos.length +
    activeLocalQueue.filter((q) => q.status !== 'Gagal').length;
  const remainingSlots = Math.max(0, MAX_PHOTOS_PER_STUDENT - totalUsedSlots);

  const aggregated = useMemo(
    () => aggregateFragmentsByQuestion(activeRecord.photos),
    [activeRecord.photos]
  );

  const processFilesSequentially = async (files: File[]) => {
    setUploadAlert(null);

    const validation = validatePhotoUploadBatch(
      totalUsedSlots,
      files.length,
      MAX_PHOTOS_PER_STUDENT
    );
    if (!validation.allowed) {
      setUploadAlert(
        validation.errorMessage ?? 'Batas maksimal 10 foto per murid tercapai.'
      );
      return;
    }

    const targetStudentId = activeStudent.id;
    const queuedItems: Array<{ local: LocalQueuedPhoto; file: File }> =
      files.map((file, idx) => ({
        local: {
          localId: `lq_${Date.now()}_${idx}`,
          fileName: file.name || `foto_${idx + 1}.jpg`,
          previewUrl: URL.createObjectURL(file),
          status: 'Menunggu',
        },
        file,
      }));

    setLocalQueue((prev) => [...prev, ...queuedItems.map((q) => q.local)]);

    for (const item of queuedItems) {
      setLocalQueue((prev) =>
        prev.map((q) =>
          q.localId === item.local.localId
            ? { ...q, status: 'Sedang Diproses' }
            : q
        )
      );

      try {
        const prepared = await prepareExamPhotoForOcr(item.file);
        await onUploadPhoto(targetStudentId, prepared);

        URL.revokeObjectURL(item.local.previewUrl);
        setLocalQueue((prev) =>
          prev.filter((q) => q.localId !== item.local.localId)
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Gagal memproses foto OCR.';
        setLocalQueue((prev) =>
          prev.map((q) =>
            q.localId === item.local.localId
              ? { ...q, status: 'Gagal', errorMessage: msg }
              : q
          )
        );
        setUploadAlert(msg);
      }
    }
  };

  const handleGalleryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';
    void processFilesSequentially(files);
  };

  const handleOpenEdit = (qNum: QuestionNumber) => {
    const current = activeRecord.questions[qNum];
    setEditingQuestion(qNum);
    setEditScoreValue(
      current.score !== null ? String(current.score) : '0'
    );
    setEditNoteValue(current.manualEdit?.note ?? '');
  };

  const handleSaveEdit = async (qNum: QuestionNumber) => {
    const parsed = Number(editScoreValue.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 8) {
      setUploadAlert('Nilai manual per soal harus berada di rentang 0 sampai 8.');
      return;
    }
    setSavingEdit(true);
    try {
      await onEditScore(activeStudent.id, qNum, parsed, editNoteValue);
      setEditingQuestion(null);
    } catch (err: unknown) {
      setUploadAlert(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan nilai.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const renderIndicatorBadge = (
    indicator: ReviewIndicator,
    recognized: boolean
  ) => {
    if (!recognized) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
          <span className="h-2 w-2 rounded-full bg-slate-300" aria-hidden="true" />
          Belum Terdeteksi
        </span>
      );
    }
    if (indicator === 'HIJAU') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          HIJAU · Terbaca &amp; Sesuai Rubrik
        </span>
      );
    }
    if (indicator === 'KUNING') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          KUNING · Perlu Tinjauan Guru
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="h-4 w-4" aria-hidden="true" />
        MERAH · Tidak Terbaca / Gagal
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Step 1: Class & Student Selector */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-3">
            <h1 className="text-xl font-bold text-[#0F274D]">
              Pemindaian &amp; Koreksi Lembar Jawaban Esai
            </h1>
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
                  Kelas {cls}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:w-[540px]">
            <div>
              <label
                htmlFor="scanner-student-search"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Cari Nama Murid ({selectedClass})
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="scanner-student-search"
                  type="text"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="Ketik nama atau nomor..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-[#0F274D] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="scanner-student-select"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Pilih Identitas Murid ({filteredRoster.length} murid)
              </label>
              <select
                id="scanner-student-select"
                value={activeStudent.id}
                onChange={(e) => {
                  setEditingQuestion(null);
                  setUploadAlert(null);
                  onSelectStudent(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-[#0F274D] focus:outline-none"
              >
                {filteredRoster.map((s) => {
                  const rec = students[s.id];
                  const marker =
                    rec && rec.photos.length > 0
                      ? ` (${rec.photos.length} foto · ${rec.totalPoints ?? '-'} pt)`
                      : '';
                  return (
                    <option key={s.id} value={s.id}>
                      {s.no}. {s.name}
                      {marker}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>
        </div>

        {/* Selected Student Metadata Bar */}
        <div className="mt-5 flex flex-col gap-4 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500">
              Murid Terpilih Saat Ini
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-lg font-bold text-[#0F274D]">
                {activeStudent.name}
              </span>
              <span className="text-sm text-slate-500">·</span>
              <span className="text-sm font-semibold text-slate-700">
                Kelas {activeStudent.classCode} (No. {activeStudent.no})
              </span>
              <span className="text-sm text-slate-500">·</span>
              <span className="font-mono text-sm font-semibold text-[#0F274D] tabular-nums">
                {activeRecord.photos.length} / {MAX_PHOTOS_PER_STUDENT} Foto
              </span>
              <span className="text-sm text-slate-500">·</span>
              <span className="text-sm font-semibold text-slate-700">
                Status: {activeRecord.status}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-red-700 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            RESET FOTO &amp; HASIL PEMERIKSAAN
          </button>
        </div>
      </section>

      {/* Step 2: Upload & Camera Section */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0F274D]">
              Upload Foto Lembar Jawaban — {activeStudent.name}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Unggah maksimal 10 foto sekaligus atau bertahap. Tidak perlu memilih nomor soal — Gemini AI otomatis membaca seluruh foto, memisahkan Soal 1–5, dan menggabungkan halaman lanjutan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={remainingSlots <= 0}
              onClick={() => {
                if (remainingSlots <= 0) {
                  setUploadAlert(
                    `Batas maksimal ${MAX_PHOTOS_PER_STUDENT} foto untuk ${activeStudent.name} sudah tercapai.`
                  );
                  return;
                }
                setCameraOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              AMBIL FOTO DENGAN KAMERA
            </button>

            <button
              type="button"
              onClick={() => {
                if (remainingSlots <= 0) {
                  setUploadAlert(
                    `Batas maksimal ${MAX_PHOTOS_PER_STUDENT} foto untuk ${activeStudent.name} sudah tercapai. Hapus salah satu foto terlebih dahulu.`
                  );
                  return;
                }
                galleryInputRef.current?.click();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-[#0F274D] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F274D] hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              UPLOAD FOTO DARI GALERI
            </button>
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={handleGalleryChange}
            />
          </div>
        </div>

        {!isOnline && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950"
          >
            <strong>Mode Offline Aktif:</strong> Foto lembar jawaban tetap dapat diambil/diunggah dan disimpan aman di IndexedDB perangkat (status{' '}
            <strong>MENUNGGU KONEKSI</strong>). Pembacaan OCR Gemini AI, upload ke Google Drive, dan pembaruan Google Sheets akan dijalankan otomatis saat koneksi internet kembali.
          </div>
        )}

        {uploadAlert && (
          <div
            role="alert"
            className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-700"
                aria-hidden="true"
              />
              <span>{uploadAlert}</span>
            </div>
            <button
              type="button"
              onClick={() => setUploadAlert(null)}
              aria-label="Tutup peringatan"
              className="text-red-700 hover:text-red-950"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Uploaded & Queued Photo Thumbnails */}
        <div className="mt-5">
          {activeRecord.photos.length === 0 && activeLocalQueue.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center">
              <ImageIcon
                className="mx-auto h-8 w-8 text-slate-400"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-slate-700">
                Belum ada foto jawaban diunggah untuk {activeStudent.name}.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Sisa kuota: {MAX_PHOTOS_PER_STUDENT} foto · Mendukung multi-upload hingga 10 halaman.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {activeRecord.photos.map((photo, index) => (
                <div
                  key={photo.id}
                  className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        url: photo.imageUrl,
                        title: `${activeStudent.name} — ${photo.fileName}`,
                      })
                    }
                    className="relative h-36 w-full overflow-hidden bg-slate-100 text-left focus-visible:outline-2 focus-visible:outline-[#0F274D]"
                    aria-label={`Perbesar foto ${photo.fileName}`}
                  >
                    <img
                      src={photo.imageUrl}
                      alt={`Lembar jawaban ${activeStudent.name} (${photo.fileName})`}
                      className="h-full w-full object-cover hover:scale-[1.02] transition-transform"
                    />
                  </button>
                  <div className="flex flex-1 flex-col justify-between p-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#0F274D] truncate">
                          #{index + 1} · {photo.fileName}
                        </span>
                      </div>
                      <p
                        className={`mt-1 font-semibold ${
                          photo.status === 'Berhasil'
                            ? 'text-emerald-700'
                            : photo.status === 'Perlu Diperiksa'
                              ? 'text-amber-700'
                              : photo.status === 'Menunggu Koneksi'
                                ? 'text-amber-800'
                                : 'text-blue-800'
                        }`}
                      >
                        Status: {photo.status}
                      </p>
                      <p className="mt-0.5 text-slate-600">
                        {photo.status === 'Menunggu Koneksi'
                          ? 'Antrean offline IndexedDB (OCR menunggu internet)'
                          : `Soal terdeteksi: ${
                              photo.detectedQuestions.length > 0
                                ? photo.detectedQuestions.join(', ')
                                : 'Tidak dikenali'
                            }`}
                      </p>
                      {photo.errorMessage && (
                        <p className="mt-1 text-red-700 line-clamp-2">
                          {photo.errorMessage}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2">
                      {photo.driveWebViewLink ? (
                        <a
                          href={photo.driveWebViewLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#0F274D] font-medium hover:underline"
                        >
                          Drive
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-slate-400">
                          {photo.isOfflinePending ? 'IndexedDB Offline' : 'Tersimpan lokal'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPhotoToDelete(photo)}
                        aria-label={`Hapus foto ${photo.fileName}`}
                        className="inline-flex items-center gap-1 font-semibold text-red-700 hover:text-red-900"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Hapus
                      </button>
                    </div>
                  </div>
                </div>
              ))}

              {activeLocalQueue.map((item) => (
                <div
                  key={item.localId}
                  className="flex flex-col overflow-hidden rounded-lg border border-blue-200 bg-blue-50/40"
                >
                  <div className="relative h-36 w-full bg-slate-100">
                    <img
                      src={item.previewUrl}
                      alt={item.fileName}
                      className="h-full w-full object-cover opacity-80"
                    />
                  </div>
                  <div className="p-3 text-xs">
                    <p className="font-bold text-[#0F274D] truncate">
                      {item.fileName}
                    </p>
                    <p className="mt-1 inline-flex items-center gap-1.5 font-semibold text-blue-800">
                      {item.status === 'Sedang Diproses' && (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      {item.status}
                    </p>
                    {item.errorMessage && (
                      <p className="mt-1 text-red-700">{item.errorMessage}</p>
                    )}
                    {item.status === 'Gagal' && (
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(item.previewUrl);
                          setLocalQueue((prev) =>
                            prev.filter((q) => q.localId !== item.localId)
                          );
                        }}
                        className="mt-2 font-semibold text-slate-600 hover:text-slate-900"
                      >
                        Tutup
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Unrecognized question number warning */}
      {aggregated.unrecognizedFragments.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <div className="flex-1">
              <h3 className="text-sm font-bold text-amber-950">
                Ditemukan Bagian Jawaban dengan Nomor Soal Tidak Terbaca / Tidak Dikenali
              </h3>
              <p className="mt-1 text-sm text-amber-900">
                Periksa foto berikut secara manual dan gunakan tombol EDIT NILAI pada nomor soal yang sesuai:
              </p>
              <ul className="mt-3 space-y-2">
                {aggregated.unrecognizedFragments.map((frag, idx) => (
                  <li
                    key={`${frag.photoId}_${idx}`}
                    className="rounded-lg border border-amber-200 bg-white p-3 text-xs text-slate-800"
                  >
                    <p className="font-semibold text-[#0F274D]">
                      Sumber: {frag.photoFileName}{' '}
                      {frag.confidenceNote ? `· ${frag.confidenceNote}` : ''}
                    </p>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-slate-700">
                      {frag.ocrText}
                    </pre>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Summary Grading Table for Student */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0F274D]">
              Rekap Nilai Esai — {activeStudent.name} ({activeStudent.classCode})
            </h2>
            <p className="text-xs text-slate-500">
              Jumlah foto: {activeRecord.photos.length} · Rumus konversi: Nilai = (Total Poin ÷ 40) × 100
            </p>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-xs font-medium text-slate-500">Total Poin</p>
              <p className="font-mono text-xl font-bold text-[#0F274D] tabular-nums">
                {formatPdfScoreCell(activeRecord.totalPoints)} / 40
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-slate-500">Nilai Skala 100</p>
              <p className="font-mono text-2xl font-bold text-[#0F274D] tabular-nums">
                {formatPdfScoreCell(activeRecord.grade100)}
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-6 py-3">Nomor Soal</th>
                <th className="px-4 py-3">Materi</th>
                <th className="px-4 py-3 text-right">Skor Murid</th>
                <th className="px-4 py-3 text-right">Maksimal</th>
                <th className="px-6 py-3">Status Pemeriksaan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {QUESTION_NUMBERS.map((qNum) => {
                const q = activeRecord.questions[qNum];
                return (
                  <tr key={qNum} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 font-bold text-[#0F274D] tabular-nums">
                      Soal {qNum}
                    </td>
                    <td className="px-4 py-3 text-slate-800">{q.topic}</td>
                    <td className="px-4 py-3 text-right font-mono text-base font-bold text-[#0F274D] tabular-nums">
                      {formatPdfScoreCell(q.score)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-500 tabular-nums">
                      {q.maxScore}
                    </td>
                    <td className="px-6 py-3">
                      {renderIndicatorBadge(q.indicator, q.recognized)}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-50 font-bold text-[#0F274D]">
                <td className="px-6 py-3.5" colSpan={2}>
                  TOTAL
                </td>
                <td className="px-4 py-3.5 text-right font-mono text-lg tabular-nums">
                  {formatPdfScoreCell(activeRecord.totalPoints)}
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                  40
                </td>
                <td className="px-6 py-3.5 font-mono tabular-nums">
                  Nilai Skala 100: {formatPdfScoreCell(activeRecord.grade100)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Step 4: Detailed OCR Evidence & Rubric Transparency */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F274D]">
            Bukti OCR &amp; Transparansi Koreksi per Soal
          </h2>
          <p className="text-sm text-slate-600">
            Tinjau teks hasil pembacaan tulisan tangan, rincian rubrik, alasan pemberian skor, atau ubah nilai secara manual melalui tombol EDIT NILAI.
          </p>
        </div>

        {QUESTION_NUMBERS.map((qNum) => {
          const q = activeRecord.questions[qNum];
          const spec = PHYSICS_QUESTIONS[qNum];
          const sourcePhotos = activeRecord.photos.filter((p) =>
            q.sourcePhotoIds.includes(p.id)
          );
          const isEditing = editingQuestion === qNum;

          return (
            <article
              key={qNum}
              className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
            >
              <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="text-base font-bold text-[#0F274D]">
                      Soal {qNum} — {spec.topic}
                    </h3>
                    <span className="text-slate-300">|</span>
                    {renderIndicatorBadge(q.indicator, q.recognized)}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {q.manualEdit
                      ? `Diedit guru pada ${new Date(
                          q.manualEdit.timestamp
                        ).toLocaleString('id-ID')} (Skor AI sebelumnya: ${
                          q.manualEdit.previousAiScore
                        }/8)${q.manualEdit.note ? ` · Catatan: ${q.manualEdit.note}` : ''}`
                      : q.aiScore !== null
                        ? `Skor otomatis AI: ${q.aiScore}/8`
                        : 'Menunggu hasil pembacaan foto'}
                  </p>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <span className="text-xs text-slate-500 block">
                      Skor Soal
                    </span>
                    <span className="font-mono text-2xl font-bold text-[#0F274D] tabular-nums">
                      {formatPdfScoreCell(q.score)} / 8
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      isEditing ? setEditingQuestion(null) : handleOpenEdit(qNum)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F274D] bg-white px-3.5 py-2 text-xs font-bold text-[#0F274D] hover:bg-[#0F274D] hover:text-white transition-colors whitespace-nowrap"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    {isEditing ? 'Tutup Editor' : 'EDIT NILAI'}
                  </button>
                </div>
              </div>

              {/* Manual Edit Drawer */}
              {isEditing && (
                <div className="rounded-lg border border-blue-200 bg-slate-50 p-4 space-y-3">
                  <p className="text-sm font-bold text-[#0F274D]">
                    Koreksi Manual Nilai Soal {qNum}
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor={`edit-score-${qNum}`}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Skor Baru (0–8)
                      </label>
                      <input
                        id={`edit-score-${qNum}`}
                        type="number"
                        min={0}
                        max={8}
                        step={0.5}
                        value={editScoreValue}
                        onChange={(e) => setEditScoreValue(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`edit-note-${qNum}`}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Catatan Guru (Opsional)
                      </label>
                      <input
                        id={`edit-note-${qNum}`}
                        type="text"
                        value={editNoteValue}
                        onChange={(e) => setEditNoteValue(e.target.value)}
                        placeholder="Misal: langkah pengerjaan benar, tulisan angka kurang jelas"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingQuestion(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={() => handleSaveEdit(qNum)}
                      className="rounded-lg bg-[#0F274D] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#163669] disabled:opacity-60"
                    >
                      {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan Nilai'}
                    </button>
                  </div>
                </div>
              )}

              {/* Conflict Alert if duplicate non-continuation answers across photos */}
              {q.conflictDetected && q.conflictOptions && q.conflictOptions.length > 1 && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-bold text-amber-950">
                        Konflik Terdeteksi: Jawaban Soal {qNum} Ditemukan pada{' '}
                        {q.conflictOptions.length} Foto Berbeda
                      </p>
                      <p className="text-xs text-amber-900 mt-0.5">
                        Nilai sebelumnya tidak ditimpa otomatis. Pilih foto jawaban yang benar atau gabungkan keduanya:
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {q.conflictOptions.map((opt) => (
                      <div
                        key={opt.photoId}
                        className="flex flex-col justify-between rounded-lg border border-amber-200 bg-white p-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0F274D]">
                              {opt.photoFileName}
                            </span>
                            <span className="font-mono text-xs font-bold text-[#0F274D]">
                              Saran AI: {opt.proposedScore}/8
                            </span>
                          </div>
                          <pre className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-xs text-slate-800">
                            {opt.ocrText}
                          </pre>
                          <p className="mt-1.5 text-xs text-slate-600">
                            {opt.reasoning}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={conflictBusyQ === qNum}
                          onClick={async () => {
                            setConflictBusyQ(qNum);
                            try {
                              await onResolveConflict(
                                activeStudent.id,
                                qNum,
                                opt.photoId
                              );
                            } finally {
                              setConflictBusyQ(null);
                            }
                          }}
                          className="mt-3 w-full rounded-md bg-[#0F274D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163669] disabled:opacity-60"
                        >
                          Gunakan Jawaban Foto Ini
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={conflictBusyQ === qNum}
                      onClick={async () => {
                        setConflictBusyQ(qNum);
                        try {
                          await onResolveConflict(
                            activeStudent.id,
                            qNum,
                            'MERGE_ALL'
                          );
                        } finally {
                          setConflictBusyQ(null);
                        }
                      }}
                      className="rounded-md border border-[#0F274D] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F274D] hover:bg-slate-50 disabled:opacity-60"
                    >
                      Gabungkan Sebagai Jawaban Bersambung
                    </button>
                  </div>
                </div>
              )}

              {/* OCR + Rubric Grid */}
              {q.recognized || q.score !== null ? (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Left: Source Photo + OCR Text */}
                  <div className="lg:col-span-5 space-y-3">
                    {sourcePhotos.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-slate-500 mb-1.5">
                          Foto Sumber Jawaban ({sourcePhotos.length})
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {sourcePhotos.map((sp) => (
                            <button
                              key={sp.id}
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  url: sp.imageUrl,
                                  title: `${activeStudent.name} — Soal ${qNum} (${sp.fileName})`,
                                })
                              }
                              className="group relative h-20 w-28 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                              aria-label={`Lihat foto sumber ${sp.fileName}`}
                            >
                              <img
                                src={sp.imageUrl}
                                alt={sp.fileName}
                                className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <p className="text-xs font-semibold text-slate-500 mb-1.5">
                        Hasil Pembacaan OCR Tulisan Murid
                      </p>
                      <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800">
                        {q.ocrText || 'Tidak ada teks OCR (nilai diinput manual).'}
                      </pre>
                    </div>
                  </div>

                  {/* Right: Rubric Breakdown & Reasoning */}
                  <div className="lg:col-span-7 space-y-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 mb-1.5">
                        Rincian Aspek Rubrik
                      </p>
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                              <th className="px-3 py-2">Aspek</th>
                              <th className="px-3 py-2">Bukti pada Jawaban</th>
                              <th className="px-3 py-2 text-right">Poin</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {q.aspects.map((asp) => (
                              <tr key={asp.aspectId}>
                                <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">
                                  {asp.aspectName}
                                </td>
                                <td className="px-3 py-2 text-slate-600">
                                  {asp.evidence || '-'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold text-[#0F274D] tabular-nums whitespace-nowrap">
                                  {asp.awardedPoints} / {asp.maxPoints}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
                      <span className="font-bold text-[#0F274D]">
                        Alasan Pemberian Skor:{' '}
                      </span>
                      {q.reasoning || '-'}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  Belum ada jawaban yang terdeteksi untuk Soal {qNum}. Unggah foto lembar jawaban atau gunakan tombol EDIT NILAI bila ingin mengisi manual.
                </p>
              )}
            </article>
          );
        })}
      </section>

      {/* Lightbox for inspecting original handwriting photo */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
        >
          <div className="relative max-h-[92vh] max-w-4xl overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <p className="text-sm font-bold text-[#0F274D] truncate">
                {lightboxImage.title}
              </p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Tutup pratinjau foto"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="max-h-[82vh] overflow-auto bg-slate-950 p-2">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title}
                className="mx-auto max-h-[78vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Camera Capture Modal */}
      <CameraCaptureModal
        open={cameraOpen}
        studentName={activeStudent.name}
        remainingSlots={remainingSlots}
        onCaptureFile={(file) => void processFilesSequentially([file])}
        onClose={() => setCameraOpen(false)}
      />

      {/* Reset Student Confirmation Modal */}
      <ConfirmModal
        open={confirmResetOpen}
        title={`Reset Foto & Nilai — ${activeStudent.name}?`}
        description={`Tindakan ini akan menghapus seluruh foto lembar jawaban, hasil OCR, dan seluruh skor esai nomor 1–5 milik ${activeStudent.name} (Kelas ${activeStudent.classCode}), mengembalikan status menjadi BELUM DIUPLOAD, serta memperbarui Google Sheets. Data murid lain tidak akan terpengaruh.`}
        confirmLabel="Ya, Reset Murid Ini"
        danger
        busy={resetBusy}
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={async () => {
          setResetBusy(true);
          try {
            await onResetStudent(activeStudent.id);
            setConfirmResetOpen(false);
          } finally {
            setResetBusy(false);
          }
        }}
      />

      {/* Delete Single Photo Confirmation Modal */}
      <ConfirmModal
        open={Boolean(photoToDelete)}
        title="Hapus Foto Lembar Jawaban?"
        description={
          photoToDelete
            ? `Hapus foto "${photoToDelete.fileName}" milik ${activeStudent.name}? Skor soal yang berasal dari foto ini akan dihitung ulang secara otomatis berdasarkan sisa foto.`
            : ''
        }
        confirmLabel="Hapus Foto"
        danger
        busy={deleteBusy}
        onCancel={() => setPhotoToDelete(null)}
        onConfirm={async () => {
          if (!photoToDelete) return;
          setDeleteBusy(true);
          try {
            await onDeletePhoto(activeStudent.id, photoToDelete.id);
            setPhotoToDelete(null);
          } finally {
            setDeleteBusy(false);
          }
        }}
      />
    </div>
  );
};
