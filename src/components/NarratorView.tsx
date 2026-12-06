import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  Volume2,
} from 'lucide-react';
import { PHYSICS_QUESTIONS, QUESTION_NUMBERS } from '../data/physicsRubric.ts';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../data/students.ts';
import type {
  ClassCode,
  QuestionNumber,
  StudentRecord,
} from '../types/grading.ts';
import {
  buildNarratorQuestionSpeech,
  buildNarratorSummarySpeech,
  formatPdfScoreCell,
} from '../utils/scoring.ts';

interface NarratorViewProps {
  students: Record<string, StudentRecord>;
  selectedClass: ClassCode;
  selectedStudentId: string;
  onSelectClass: (classCode: ClassCode) => void;
  onSelectStudent: (studentId: string) => void;
}

type NarratorStep = 1 | 2 | 3 | 4 | 5 | 'SUMMARY';

export const NarratorView: React.FC<NarratorViewProps> = ({
  students,
  selectedClass,
  selectedStudentId,
  onSelectClass,
  onSelectStudent,
}) => {
  const [mode, setMode] = useState<'SINGLE' | 'CLASS'>('SINGLE');
  const [currentStep, setCurrentStep] = useState<NarratorStep>(1);
  const [playbackState, setPlaybackState] = useState<
    'IDLE' | 'SPEAKING' | 'PAUSED' | 'WAITING_TEACHER'
  >('IDLE');
  const [rate, setRate] = useState(0.95);
  const [volume, setVolume] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [speechSupported, setSpeechSupported] = useState(true);

  const isSpeakingSessionRef = useRef(false);

  const roster = STUDENTS_BY_CLASS[selectedClass];
  const activeStudentIndex = useMemo(() => {
    const idx = roster.findIndex((s) => s.id === selectedStudentId);
    return idx >= 0 ? idx : 0;
  }, [roster, selectedStudentId]);

  const activeStudent = roster[activeStudentIndex];
  const activeRecord = students[activeStudent.id];

  // Load available Indonesian voices
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechSupported(false);
      return;
    }

    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      const sorted = [...list].sort((a, b) => {
        const aId = a.lang.toLowerCase().startsWith('id') ? 0 : 1;
        const bId = b.lang.toLowerCase().startsWith('id') ? 0 : 1;
        return aId - bId;
      });
      setVoices(sorted);
      if (!selectedVoiceURI && sorted.length > 0) {
        const indonesian =
          sorted.find((v) => v.lang.toLowerCase() === 'id-id') ??
          sorted.find((v) => v.lang.toLowerCase().startsWith('id')) ??
          sorted[0];
        if (indonesian) setSelectedVoiceURI(indonesian.voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [selectedVoiceURI]);

  const buildTextForStep = (
    record: StudentRecord,
    step: NarratorStep,
    includeStudentIntro: boolean
  ): string => {
    const intro = includeStudentIntro
      ? `${record.student.name}, kelas ${record.student.classCode}. `
      : '';
    if (step === 'SUMMARY') {
      return `${intro}${buildNarratorSummarySpeech(record)}`;
    }
    const q = record.questions[step];
    return `${intro}${buildNarratorQuestionSpeech(step, q)}`;
  };

  const currentSpokenText = useMemo(
    () =>
      buildTextForStep(
        activeRecord,
        currentStep,
        currentStep === 1
      ),
    [activeRecord, currentStep]
  );

  const speakStep = (record: StudentRecord, step: NarratorStep) => {
    const text = buildTextForStep(record, step, step === 1);
    setCurrentStep(step);

    if (!speechSupported || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setPlaybackState('WAITING_TEACHER');
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'id-ID';
    utterance.rate = rate;
    utterance.volume = volume;

    const chosenVoice = voices.find((v) => v.voiceURI === selectedVoiceURI);
    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }

    isSpeakingSessionRef.current = true;
    setPlaybackState('SPEAKING');

    utterance.onend = () => {
      if (isSpeakingSessionRef.current) {
        // CRITICAL REQUIREMENT: Stop and wait for teacher command after reading 1 question!
        setPlaybackState('WAITING_TEACHER');
      }
    };
    utterance.onerror = () => {
      setPlaybackState('WAITING_TEACHER');
    };

    window.speechSynthesis.speak(utterance);
  };

  const handlePlayStart = () => {
    speakStep(activeRecord, currentStep);
  };

  const handlePause = () => {
    if (!speechSupported) return;
    window.speechSynthesis.pause();
    setPlaybackState('PAUSED');
  };

  const handleResume = () => {
    if (!speechSupported) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setPlaybackState('SPEAKING');
    } else {
      speakStep(activeRecord, currentStep);
    }
  };

  const handleRepeat = () => {
    speakStep(activeRecord, currentStep);
  };

  const handleNextQuestion = () => {
    if (currentStep === 1) speakStep(activeRecord, 2);
    else if (currentStep === 2) speakStep(activeRecord, 3);
    else if (currentStep === 3) speakStep(activeRecord, 4);
    else if (currentStep === 4) speakStep(activeRecord, 5);
    else if (currentStep === 5) speakStep(activeRecord, 'SUMMARY');
    else if (mode === 'CLASS') {
      handleNextStudent();
    } else {
      setPlaybackState('IDLE');
      setCurrentStep(1);
    }
  };

  const handleNextStudent = () => {
    const nextIdx = (activeStudentIndex + 1) % roster.length;
    const nextStudent = roster[nextIdx];
    onSelectStudent(nextStudent.id);
    setCurrentStep(1);
    speakStep(students[nextStudent.id], 1);
  };

  const handleStop = () => {
    isSpeakingSessionRef.current = false;
    if (speechSupported && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlaybackState('IDLE');
  };

  const activeQuestionObj =
    currentStep === 'SUMMARY' ? null : activeRecord.questions[currentStep];

  return (
    <div className="space-y-6">
      {/* Configuration Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0F274D]">
              Mode Narator Koreksi Esai (Bahasa Indonesia)
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Narator membacakan skor soal satu per satu lalu berhenti menunggu perintah Anda agar Anda memiliki waktu menandai kertas jawaban fisik.
            </p>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1 w-fit">
            <button
              type="button"
              onClick={() => setMode('SINGLE')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                mode === 'SINGLE'
                  ? 'bg-[#0F274D] text-white'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              Mode Per Murid
            </button>
            <button
              type="button"
              onClick={() => setMode('CLASS')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                mode === 'CLASS'
                  ? 'bg-[#0F274D] text-white'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              Mode Berurutan Seluruh Kelas
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              htmlFor="narrator-class"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Pilih Kelas
            </label>
            <select
              id="narrator-class"
              value={selectedClass}
              onChange={(e) => {
                handleStop();
                setCurrentStep(1);
                onSelectClass(e.target.value as ClassCode);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900"
            >
              {CLASS_LIST.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls} ({STUDENTS_BY_CLASS[cls].length} murid)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="narrator-student"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Pilih Murid ({activeStudentIndex + 1} / {roster.length})
            </label>
            <select
              id="narrator-student"
              value={activeStudent.id}
              onChange={(e) => {
                handleStop();
                setCurrentStep(1);
                onSelectStudent(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900"
            >
              {roster.map((s) => {
                const rec = students[s.id];
                return (
                  <option key={s.id} value={s.id}>
                    {s.no}. {s.name} ({rec?.totalPoints ?? '-'}/40)
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label
              htmlFor="narrator-voice"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Pilihan Suara Perangkat (id-ID)
            </label>
            <select
              id="narrator-voice"
              value={selectedVoiceURI}
              onChange={(e) => setSelectedVoiceURI(e.target.value)}
              disabled={!speechSupported || voices.length === 0}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900"
            >
              {voices.length === 0 ? (
                <option value="">Suara Bawaan Browser (id-ID)</option>
              ) : (
                voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="narrator-rate"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Kecepatan: {rate.toFixed(2)}x
              </label>
              <input
                id="narrator-rate"
                type="range"
                min={0.6}
                max={1.4}
                step={0.05}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
                className="w-full accent-[#0F274D]"
              />
            </div>
            <div>
              <label
                htmlFor="narrator-volume"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Volume: {Math.round(volume * 100)}%
              </label>
              <input
                id="narrator-volume"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full accent-[#0F274D]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Active Teleprompter Display */}
      <section className="rounded-xl border border-[#0F274D]/20 bg-white p-6 md:p-8">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500">
              Sedang Membacakan Nilai Murid
            </p>
            <h2 className="mt-1 text-2xl font-bold text-[#0F274D] md:text-3xl">
              {activeStudent.name}
            </h2>
            <p className="mt-1 text-sm font-semibold text-slate-600">
              Kelas {activeStudent.classCode} · No. Absen {activeStudent.no} · Status:{' '}
              {activeRecord.status}
            </p>
          </div>

          <div className="flex items-center gap-6 rounded-xl border border-slate-200 bg-slate-50 px-5 py-3">
            <div>
              <p className="text-xs font-semibold text-slate-500">
                Total Sementara
              </p>
              <p className="font-mono text-2xl font-bold text-[#0F274D] tabular-nums">
                {formatPdfScoreCell(activeRecord.totalPoints)} / 40
              </p>
            </div>
            <div className="h-10 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-slate-500">Skala 100</p>
              <p className="font-mono text-2xl font-bold text-[#0F274D] tabular-nums">
                {formatPdfScoreCell(activeRecord.grade100)}
              </p>
            </div>
          </div>
        </div>

        {/* Stepper Selector */}
        <div className="mt-6 flex flex-wrap gap-2">
          {QUESTION_NUMBERS.map((qNum) => {
            const q = activeRecord.questions[qNum];
            const isCurrent = currentStep === qNum;
            return (
              <button
                key={qNum}
                type="button"
                onClick={() => speakStep(activeRecord, qNum)}
                className={`rounded-lg border px-4 py-2 text-left transition-colors ${
                  isCurrent
                    ? 'border-[#0F274D] bg-[#0F274D] text-white'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <span className="block text-xs font-semibold opacity-80">
                  Soal {qNum}
                </span>
                <span className="font-mono text-base font-bold tabular-nums">
                  {q.score !== null ? `${q.score} / 8` : 'Belum Dinilai'}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => speakStep(activeRecord, 'SUMMARY')}
            className={`rounded-lg border px-4 py-2 text-left transition-colors ${
              currentStep === 'SUMMARY'
                ? 'border-[#0F274D] bg-[#0F274D] text-white'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <span className="block text-xs font-semibold opacity-80">
              Total Akhir
            </span>
            <span className="font-mono text-base font-bold tabular-nums">
              {formatPdfScoreCell(activeRecord.totalPoints)} / 40
            </span>
          </button>
        </div>

        {/* Big Score & Spoken Transcript Focus Box */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4 rounded-xl bg-[#0F274D] p-6 text-white flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-blue-200">
                {currentStep === 'SUMMARY'
                  ? 'RINGKASAN NILAI AKHIR'
                  : `SOAL NOMOR ${currentStep}`}
              </p>
              <p className="mt-1 text-lg font-bold">
                {currentStep === 'SUMMARY'
                  ? 'Total Esai & Nilai Skala 100'
                  : PHYSICS_QUESTIONS[currentStep as QuestionNumber].topic}
              </p>
            </div>

            <div className="my-6">
              {currentStep === 'SUMMARY' ? (
                <div className="font-mono text-5xl font-bold tabular-nums">
                  {formatPdfScoreCell(activeRecord.totalPoints)}
                  <span className="text-2xl text-blue-200"> / 40</span>
                </div>
              ) : activeQuestionObj?.score !== null &&
                activeQuestionObj?.score !== undefined ? (
                <div className="font-mono text-5xl font-bold tabular-nums">
                  {activeQuestionObj.score}
                  <span className="text-2xl text-blue-200"> / 8</span>
                </div>
              ) : (
                <div className="text-2xl font-bold text-amber-300">
                  {activeQuestionObj?.needsReview ||
                  activeQuestionObj?.conflictDetected
                    ? 'Perlu Diperiksa'
                    : 'Belum Dinilai'}
                </div>
              )}
            </div>

            <p className="text-xs text-blue-100">
              Status Pemutar:{' '}
              <span className="font-bold text-white">
                {playbackState === 'SPEAKING'
                  ? 'Sedang Membacakan'
                  : playbackState === 'PAUSED'
                    ? 'Dijeda (Pause)'
                    : playbackState === 'WAITING_TEACHER'
                      ? 'Menunggu Perintah Guru'
                      : 'Siap Diputar'}
              </span>
            </p>
          </div>

          <div className="lg:col-span-8 flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-6">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <Volume2 className="h-4 w-4 text-[#0F274D]" aria-hidden="true" />
                Teks yang Dibacakan Narator
              </div>
              <p className="mt-3 text-xl font-semibold leading-relaxed text-slate-900">
                “{currentSpokenText}”
              </p>
              {!speechSupported && (
                <p className="mt-3 text-xs font-semibold text-amber-800">
                  Browser ini tidak menyediakan Web Speech API SpeechSynthesis. Anda tetap dapat memandu penandaan nilai dengan layar teks di atas dan tombol SOAL BERIKUTNYA.
                </p>
              )}
            </div>

            {/* Playback Controls */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-200 pt-5">
              <button
                type="button"
                onClick={handlePlayStart}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#163669] whitespace-nowrap"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                PLAY / MULAI
              </button>

              <button
                type="button"
                onClick={handlePause}
                disabled={playbackState !== 'SPEAKING'}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Pause className="h-4 w-4" aria-hidden="true" />
                PAUSE
              </button>

              <button
                type="button"
                onClick={handleResume}
                disabled={playbackState !== 'PAUSED'}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                LANJUTKAN
              </button>

              <button
                type="button"
                onClick={handleRepeat}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                ULANGI
              </button>

              <button
                type="button"
                onClick={handleNextQuestion}
                className="inline-flex items-center gap-2 rounded-lg border border-[#0F274D] bg-blue-50 px-4 py-2.5 text-sm font-bold text-[#0F274D] hover:bg-[#0F274D] hover:text-white transition-colors whitespace-nowrap"
              >
                <SkipForward className="h-4 w-4" aria-hidden="true" />
                SOAL BERIKUTNYA
              </button>

              <button
                type="button"
                onClick={handleNextStudent}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                <FastForward className="h-4 w-4" aria-hidden="true" />
                MURID BERIKUTNYA
              </button>

              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800 hover:bg-red-100 whitespace-nowrap"
              >
                <Square className="h-4 w-4" aria-hidden="true" />
                STOP
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
