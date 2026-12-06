/**
 * Enhances readability of handwritten exam photos before sending to Gemini OCR
 * and keeps compressed payloads well within Vercel Serverless Function limits:
 * - Respects browser EXIF orientation
 * - Scales oversized camera photos cleanly to <= 1600px longest side
 * - Applies gentle contrast/brightness normalization for clearer ink legibility
 * - Outputs both base64 DataURL and binary Blob for IndexedDB & chunked Drive uploads
 */
export interface PreparedExamPhoto {
  fileName: string;
  mimeType: string;
  base64Data: string;
  blob: Blob;
  sizeBytes: number;
}

export async function prepareExamPhotoForOcr(
  file: File
): Promise<PreparedExamPhoto> {
  const validMime =
    file.type === 'image/png' || file.type === 'image/webp'
      ? file.type
      : 'image/jpeg';

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas tidak tersedia pada browser ini.'));
          return;
        }

        ctx.filter = 'contrast(1.08) brightness(1.02)';
        ctx.drawImage(img, 0, 0, width, height);

        const outputMime =
          validMime === 'image/png' ? 'image/png' : 'image/jpeg';
        const quality = outputMime === 'image/jpeg' ? 0.86 : undefined;
        const dataUrl = canvas.toDataURL(outputMime, quality);

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            if (!blob) {
              reject(new Error('Gagal mengonversi foto hasil kompresi.'));
              return;
            }
            resolve({
              fileName: file.name || `lembar_jawaban_${Date.now()}.jpg`,
              mimeType: outputMime,
              base64Data: dataUrl,
              blob,
              sizeBytes: blob.size,
            });
          },
          outputMime,
          quality
        );
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Gagal membaca file gambar "${file.name}".`));
    };
    img.src = url;
  });
}

export function blobToBase64DataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca data Blob foto.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file dari IndexedDB.'));
    reader.readAsDataURL(blob);
  });
}
