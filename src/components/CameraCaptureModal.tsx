import React, { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';

interface CameraCaptureModalProps {
  open: boolean;
  studentName: string;
  remainingSlots: number;
  onCaptureFile: (file: File) => void;
  onClose: () => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  open,
  studentName,
  remainingSlots,
  onCaptureFile,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(
    'environment'
  );
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(
    null
  );
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopStream();
      setCapturedPreviewUrl(null);
      setCapturedBlob(null);
      setCameraError(null);
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      setStarting(true);
      setCameraError(null);
      stopStream();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStarting(false);
        setCameraError(
          'Browser atau perangkat ini tidak mendukung akses kamera langsung (getUserMedia). Gunakan tombol Kamera Perangkat / Upload Galeri di bawah.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          setCameraError(
            `Izin kamera ditolak atau kamera tidak tersedia (${msg}). Pastikan akses kamera diizinkan melalui HTTPS atau gunakan tombol kamera perangkat / upload dari galeri.`
          );
        }
      } finally {
        if (!cancelled) setStarting(false);
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facingMode]);

  const handleTakeSnapshot = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        setCapturedBlob(blob);
        setCapturedPreviewUrl(url);
      },
      'image/jpeg',
      0.92
    );
  };

  const handleConfirmSnapshot = () => {
    if (!capturedBlob) return;
    const file = new File(
      [capturedBlob],
      `kamera_${Date.now()}.jpg`,
      { type: 'image/jpeg' }
    );
    if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    setCapturedPreviewUrl(null);
    setCapturedBlob(null);
    onCaptureFile(file);
    onClose();
  };

  const handleRetake = () => {
    if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    setCapturedPreviewUrl(null);
    setCapturedBlob(null);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2
              id="camera-modal-title"
              className="text-base font-bold text-[#0F274D]"
            >
              Ambil Foto Lembar Jawaban — {studentName}
            </h2>
            <p className="text-xs text-slate-500">
              Sisa kuota foto: {remainingSlots} dari 10 · Pastikan tulisan tangan terlihat jelas dan terang
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup kamera"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="bg-slate-950 p-4">
          {cameraError ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
              <p className="font-semibold">Kamera Langsung Tidak Tersedia</p>
              <p className="mt-1 leading-relaxed">{cameraError}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => fallbackInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163669]"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Buka Kamera HP / Pilih File
                </button>
                <input
                  ref={fallbackInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onCaptureFile(file);
                      onClose();
                    }
                  }}
                />
              </div>
            </div>
          ) : capturedPreviewUrl ? (
            <div className="relative flex items-center justify-center">
              <img
                src={capturedPreviewUrl}
                alt="Pratinjau hasil jepretan kamera"
                className="max-h-[55vh] w-auto rounded-lg object-contain"
              />
            </div>
          ) : (
            <div className="relative flex min-h-[280px] items-center justify-center">
              {starting && (
                <p className="text-sm text-slate-300">Menyalakan kamera...</p>
              )}
              <video
                ref={videoRef}
                playsInline
                muted
                className={`max-h-[55vh] w-full rounded-lg object-contain ${
                  starting ? 'hidden' : 'block'
                }`}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-4">
          <div className="flex items-center gap-2">
            {!cameraError && !capturedPreviewUrl && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((m) =>
                    m === 'environment' ? 'user' : 'environment'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Ganti Kamera
              </button>
            )}
            <button
              type="button"
              onClick={() => fallbackInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Kamera Native / Galeri
            </button>
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onCaptureFile(file);
                  onClose();
                }
              }}
            />
          </div>

          <div className="flex items-center gap-2">
            {capturedPreviewUrl ? (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Ulangi Foto
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSnapshot}
                  className="rounded-lg bg-[#0F274D] px-5 py-2 text-sm font-semibold text-white hover:bg-[#163669]"
                >
                  Gunakan &amp; Proses OCR
                </button>
              </>
            ) : (
              !cameraError && (
                <button
                  type="button"
                  onClick={handleTakeSnapshot}
                  disabled={starting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F274D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163669] disabled:opacity-60"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Jepret Foto
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
