# SCAN-ESAI FISIKA KELAS X — AI SMART GRADING & AUTOMATIC SCORE RECORDER

Aplikasi web produksi (**Progressive Web App / PWA**) siap-deploy ke **Vercel** untuk pemindaian lembar jawaban esai Fisika Kelas X (5 soal esai, skor maksimal 8 poin per soal, total maksimal 40 poin, konversi skala 100), pembacaan tulisan tangan berbasis **Gemini AI OCR**, pemeriksaan otomatis berdasarkan pedoman penskoran resmi, penyimpanan foto terstruktur di **Google Drive**, pencatatan nilai otomatis ke **Google Sheets**, narator suara Bahasa Indonesia, ekspor daftar nilai **PDF A4 Landscape**, serta **dukungan penuh mode Offline & Auto-Sync**.

---

## Arsitektur & Fitur Utama

1. **Frontend PWA (React 19 + Vite + Tailwind CSS + Service Worker)**:
   - Manifest PWA (`/manifest.webmanifest`), Service Worker (`/service-worker.js` + `/sw-sync.js`), serta ikon aplikasi (`192x192`, `512x512`, `maskable`, `apple-touch-icon`).
   - Database lokal **IndexedDB** (`scan-esai-fisika-offline-db`) untuk menyimpan snapshot 164 murid (X-1 s.d. X-4), foto lembar jawaban dalam bentuk binary `Blob`, antrean sinkronisasi offline, serta pendeteksian konflik versi.
2. **Backend Serverless Vercel (`api/index.ts` → `server/app.ts`)**:
   - Berjalan mulus di Vercel Serverless Functions (`maxDuration: 60`, `memory: 1024` via `vercel.json`) sekaligus dapat dijalankan lokal menggunakan `npm run dev` (`server.ts`).
   - Seluruh rahasia (`GEMINI_API_KEY`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY`, `DATABASE_URL`) tetap berada di sisi server.
3. **Autentikasi Google OAuth 2.0 Server-Side & Keamanan Token**:
   - Endpoint `/api/auth/google` dan `/api/auth/google/callback` meminta izin offline (`access_type=offline`, `prompt=consent`) dan menyimpan refresh token terenkripsi **AES-256-GCM** di PostgreSQL (`oauth_sessions`) dengan cookie `HttpOnly`, `Secure`, dan `SameSite=Lax`.
4. **Google Drive & Google Sheets Terstruktur**:
   - **Google Drive v3 Resumable Chunked Upload**: Foto diunggah dalam potongan chunk (`<= 4.5 MB` batas payload Vercel) ke hirarki folder `SCAN-ESAI FISIKA KELAS X / <Kelas> / <Nama Murid>` lengkap dengan metadata `appProperties` serta pencegahan duplikasi idempoten.
   - **Google Sheets**: Sinkronisasi terpadu ke tab `REKAP X-1`, `REKAP X-2`, `REKAP X-3`, `REKAP X-4` (kolom `A:N` mencakup skor soal 1–5, total, skala 100, status, riwayat edit manual, waktu sinkronisasi, dan link Drive), `DETAIL KOREKSI`, serta `LOG AKTIVITAS`.

---

## Panduan Deployment & Konfigurasi (Tahap 1 s.d. Tahap 5)

### Tahap 1 — Persiapan Kode & Build Lokal

1. Pastikan Node.js `>= 20` terpasang, lalu instal dependensi:
   ```bash
   npm install
   ```
2. Verifikasi TypeScript, unit test logika penilaian, dan build produksi:
   ```bash
   npx tsx --test src/utils/scoring.test.ts
   npm run lint
   npm run build
   ```
   Pastikan folder `dist/` menghasilkan `manifest.webmanifest`, `service-worker.js`, `sw-sync.js`, dan aset JavaScript/CSS tanpa galat.

---

### Tahap 2 — Konfigurasi Google Cloud Console (OAuth 2.0, Sheets & Drive API)

1. Buka [Google Cloud Console](https://console.cloud.google.com/) dan pilih/buat project.
2. Aktifkan API berikut pada **APIs & Services → Library**:
   - **Google Sheets API** (`sheets.googleapis.com`)
   - **Google Drive API** (`drive.googleapis.com`)
3. Konfigurasikan **OAuth Consent Screen**:
   - User Type: **External** (atau **Internal** untuk Google Workspace sekolah).
   - Tambahkan scope wajib:
     - `https://www.googleapis.com/auth/spreadsheets`
     - `https://www.googleapis.com/auth/drive.file`
     - `openid`, `email`, `profile`
   - Bila masih berstatus *Testing*, masukkan email guru penguji ke bagian **Test users**.
4. Buat kredensial di **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**:
     - `http://localhost:3000` (untuk pengembangan lokal)
     - `https://<nama-domain-vercel-anda>.vercel.app` (domain produksi Vercel)
   - **Authorized redirect URIs**:
     - `http://localhost:3000/api/auth/google/callback`
     - `https://<nama-domain-vercel-anda>.vercel.app/api/auth/google/callback`
5. Catat **Client ID** (`GOOGLE_CLIENT_ID`) dan **Client Secret** (`GOOGLE_CLIENT_SECRET`).

---

### Tahap 3 — Persiapan Database PostgreSQL & Environment Variables

Aplikasi mendukung **PostgreSQL** (`DATABASE_URL`) dari layanan kompatibel Vercel (seperti **Neon**, **Supabase**, atau **Vercel Postgres**).

1. Buat database PostgreSQL, lalu salin connection string (`postgresql://...`).
2. Jalankan file DDL `/db/schema.sql` pada SQL Editor database Anda (opsional, karena backend juga otomatis membuat tabel saat cold start pertama jika belum ada):
   - Tabel yang dibuat: `app_state_students`, `activity_logs`, `sync_queue`, `sheets_config`, `oauth_sessions`, `processed_idempotency_keys`.
3. Buat kunci enkripsi 32-byte hex untuk mengenkripsi token OAuth di database:
   ```bash
   openssl rand -hex 32
   ```
4. Siapkan **Environment Variables** berikut (lihat contoh pada `.env.example`):

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `GEMINI_API_KEY` | Ya | API key Gemini AI dari Google AI Studio (hanya dibaca backend). |
| `APP_URL` | Ya | URL publik aplikasi Vercel, misal `https://scan-esai-fisika.vercel.app`. |
| `DATABASE_URL` | Ya (Produksi) | Connection string PostgreSQL (`postgresql://user:pass@host/db?sslmode=require`). |
| `GOOGLE_CLIENT_ID` | Ya | OAuth 2.0 Client ID dari Google Cloud Console. |
| `GOOGLE_CLIENT_SECRET` | Ya | OAuth 2.0 Client Secret dari Google Cloud Console. |
| `GOOGLE_REDIRECT_URI` | Ya | `https://<domain-vercel-anda>/api/auth/google/callback`. |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Ya (Produksi) | Hex string 64 karakter (32 byte) untuk enkripsi AES-256-GCM token OAuth. |
| `GOOGLE_SPREADSHEET_ID` | Opsional | ID Google Spreadsheet default apabila ingin langsung ditautkan. |

> **Keamanan Penting:** Jangan pernah menaruh variabel dengan rahasia (API Key, Client Secret, DB URL, Encryption Key) dengan awalan `VITE_` dan jangan pernah commit `.env` ke Git.

---

### Tahap 4 — Deploy ke Vercel melalui GitHub

1. Push seluruh kode proyek ini ke repository GitHub Anda.
2. Masuk ke [Vercel Dashboard](https://vercel.com/new) → **Add New Project** → pilih repository GitHub tersebut.
3. Pada **Build & Output Settings**, pastikan pengaturan sesuai `vercel.json`:
   - **Framework Preset**: `Vite` (atau `Other` — mengikuti `vercel.json`)
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Masukkan seluruh **Environment Variables** dari Tahap 3 ke menu **Settings → Environment Variables** (untuk *Production* dan *Preview*), lalu klik **Deploy**.
5. Setelah deploy selesai, buka `https://<domain-vercel-anda>/api/health` untuk memverifikasi respons JSON (`serverOk: true`, `databaseMode: "postgres"`, `geminiConfigured: true`, `oauthServerConfigured: true`).
6. Buka aplikasi utama, masuk ke menu **Google Sheets & Pengaturan**, klik **HUBUNGKAN GOOGLE**, selesaikan persetujuan OAuth 2.0, lalu klik **UJI KONEKSI** serta buat/pilih Spreadsheet tujuan.

---

### Tahap 5 — Pengujian Online, Mode Offline (PWA), & Auto-Sync

1. **Instalasi PWA**:
   - Di Chrome/Edge Desktop/Android, klik tombol **Pasang Aplikasi (PWA)** pada sidebar/header atau ikon Install di address bar.
   - Di Safari iOS, ketuk **Pasang di iOS** → ikuti panduan *Share → Add to Home Screen*.
2. **Pengujian Mode Online**:
   - Pilih Kelas (`X-1` s.d. `X-4`) dan Nama Murid, unggah foto lembar jawaban melalui Kamera atau Galeri (maksimal 10 foto/murid).
   - Verifikasi hasil OCR Gemini AI, skor rubrik otomatis (`0–8` per soal, total `/40`, skala `100`), link file di folder Google Drive (`SCAN-ESAI FISIKA KELAS X/<Kelas>/<Nama Murid>`), pembaruan baris di Google Sheets, Narator Suara Bahasa Indonesia, serta ekspor PDF A4 Landscape.
3. **Pengujian Mode Offline & Auto-Sync**:
   - Buka aplikasi saat online sekali agar Service Worker dan data 164 murid tersimpan di IndexedDB.
   - Putuskan koneksi internet (atau aktifkan **Offline** pada Chrome DevTools → Network).
   - Pastikan indikator header berubah menjadi **MODE OFFLINE**.
   - Lakukan refresh halaman (`F5`): aplikasi tetap terbuka normal dari cache Service Worker.
   - Pilih murid, ambil/upload foto lembar jawaban atau edit nilai manual: foto tersimpan aman di **IndexedDB** dengan status **Menunggu Koneksi**, dan antrean tercatat di header/Dashboard.
   - Aktifkan kembali koneksi internet: **Auto-Sync Engine** secara otomatis mengunggah chunk foto ke Google Drive, menjalankan OCR + penilaian Gemini AI di backend, dan menyinkronkan nilai ke Google Sheets. Jika terdapat perubahan versi di server/Sheets, modal **Penyelesaian Konflik Data** akan muncul agar guru dapat memilih mempertahankan data perangkat atau data server.
