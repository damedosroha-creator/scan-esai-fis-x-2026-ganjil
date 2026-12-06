import type { QuestionNumber } from '../types/grading.ts';

export const QUESTION_NUMBERS: QuestionNumber[] = [1, 2, 3, 4, 5];

export interface RubricAspectSpec {
  aspectId: string;
  aspectName: string;
  maxPoints: number;
  criteria: string;
}

export interface PhysicsQuestionSpec {
  questionNumber: QuestionNumber;
  topic: string;
  narratorTopic: string;
  maxScore: 8;
  questionText: string;
  solutionSummary: string;
  correctionNotes: string;
  aspects: RubricAspectSpec[];
}

export const GENERAL_GRADING_PRINCIPLES = `KETENTUAN UMUM PENSKORAN (WAJIB DIPATUHI):
1. Prinsip utama koreksi: skor maksimum setiap soal adalah 8 poin dan skor minimum untuk jawaban yang menunjukkan usaha/konsep relevan adalah 2 poin.
2. Jika jawaban akhir benar dan siswa telah menunjukkan sekurang-kurangnya langkah awal yang relevan (misalnya menuliskan rumus, hubungan konsep, atau substitusi yang benar), berikan nilai penuh 8 poin, meskipun langkahnya singkat dan tidak serinci pembahasan resmi.
3. Untuk jawaban yang belum benar, gunakan rincian rubrik per soal. Berikan poin sesuai bukti pemahaman yang tampak pada lembar jawaban. Jangan mengurangi nilai hanya karena siswa memakai susunan kalimat atau metode penulisan yang berbeda, selama konsep dan hasilnya setara.
4. Pedoman batas bawah: jawaban yang hanya menyalin informasi soal tanpa menunjukkan konsep, rumus, identifikasi, atau proses yang relevan tidak otomatis memperoleh 2 poin. Skor 2 diberikan bila sudah ada usaha substantif yang masih berkaitan dengan tuntutan soal.
5. Total skor 5 soal = maksimal 40 poin. Konversi ke skala 100: Nilai = (Total Poin ÷ 40) × 100.`;

export const PHYSICS_QUESTIONS: Record<QuestionNumber, PhysicsQuestionSpec> = {
  1: {
    questionNumber: 1,
    topic: 'Variabel Eksperimen',
    narratorTopic: 'variabel eksperimen',
    maxScore: 8,
    questionText:
      'Sekelompok siswa kelas X melakukan eksperimen laboratorium untuk menyelidiki pengaruh luas permukaan parasut kertas (A) terhadap waktu jatuh bebas (t) sebuah beban bermassa 20 gram yang dijatuhkan dari ketinggian tetap H = 2,5 meter. Eksperimen diulang sebanyak 3 kali untuk setiap variasi luas parasut guna memperoleh data yang presisi. Identifikasi dan tentukan secara tepat: (1) Variabel bebas, (2) Variabel terikat, dan (3) Minimal dua variabel kontrol dalam eksperimen ini.',
    solutionSummary:
      'Variabel bebas = luas permukaan parasut (A) [variasi 100, 200, 300, 400 cm²]; Variabel terikat = waktu jatuh beban (t) atau rata-rata waktu jatuh (s); Variabel kontrol (minimal 2) = massa beban tetap 20 gram, ketinggian awal pelepasan tetap 2,5 m, bahan/bentuk parasut, cara melepas beban, atau kondisi angin/lingkungan.',
    correctionNotes:
      'Pengulangan 3 kali merupakan prosedur pengukuran untuk keandalan data, bukan variabel bebas. Bila siswa menyebut dua atau lebih kontrol yang valid, berikan seluruh poin kontrol. Jawaban akhir lengkap dengan identifikasi minimal yang benar memperoleh 8 poin penuh.',
    aspects: [
      {
        aspectId: 'q1_bebas',
        aspectName: 'Variabel bebas',
        maxPoints: 2,
        criteria: 'Tepat menyebut luas permukaan parasut (A).',
      },
      {
        aspectId: 'q1_terikat',
        aspectName: 'Variabel terikat',
        maxPoints: 2,
        criteria: 'Tepat menyebut waktu jatuh (t), termasuk rata-ratanya.',
      },
      {
        aspectId: 'q1_kontrol_1',
        aspectName: 'Kontrol pertama',
        maxPoints: 2,
        criteria:
          'Menyebut satu variabel kontrol yang benar, misalnya massa 20 g atau tinggi 2,5 m.',
      },
      {
        aspectId: 'q1_kontrol_2',
        aspectName: 'Kontrol kedua',
        maxPoints: 2,
        criteria: 'Menyebut variabel kontrol kedua yang benar dan berbeda.',
      },
    ],
  },
  2: {
    questionNumber: 2,
    topic: 'Analisis Dimensi',
    narratorTopic: 'analisis dimensi',
    maxScore: 8,
    questionText:
      'Cepat rambat gelombang mekanik longitudinal (v) bergantung pada modulus elastisitas Bulk (B) dan massa jenis batuan (ρ) dengan model v = k · Bˣ · ρʸ (k konstanta tak berdimensi, [v] = m/s, [ρ] = kg/m³, dan B berdimensi setara tekanan/gaya per luas). Berdasarkan prinsip homogenitas analisis dimensi, tuliskan bentuk akhir persamaan fisikanya yang benar tanpa tanda pangkat negatif, serta tentukan satuan SI turunan dari modulus Bulk (B).',
    solutionSummary:
      '[v] = L T⁻¹; [ρ] = M L⁻³; [B] = M L⁻¹ T⁻²; substitusi memberi x + y = 0, -x - 3y = 1, -2x = -1 → x = 1/2 dan y = -1/2. Persamaan akhir tanpa pangkat negatif: v = k √(B/ρ). Satuan SI modulus Bulk (B): Pa (pascal) atau N/m² atau kg m⁻¹ s⁻².',
    correctionNotes:
      'Penulisan akar √(B/ρ) atau √B / √ρ setara. Pastikan tidak ada tanda pangkat negatif pada persamaan akhir kecepatan rambat gelombang.',
    aspects: [
      {
        aspectId: 'q2_dim_v_rho',
        aspectName: 'Dimensi v dan ρ',
        maxPoints: 2,
        criteria: 'Menuliskan [v] = L T⁻¹ dan [ρ] = M L⁻³ dengan benar.',
      },
      {
        aspectId: 'q2_dim_B',
        aspectName: 'Dimensi B',
        maxPoints: 2,
        criteria: 'Menentukan [B] = M L⁻¹ T⁻² dari tekanan (gaya/luas).',
      },
      {
        aspectId: 'q2_pangkat',
        aspectName: 'Persamaan pangkat',
        maxPoints: 2,
        criteria:
          'Menyusun persamaan pangkat dimensi M, L, T dan memperoleh x = 1/2, y = -1/2.',
      },
      {
        aspectId: 'q2_hasil_satuan',
        aspectName: 'Hasil dan satuan',
        maxPoints: 2,
        criteria:
          'Menulis v = k√(B/ρ) serta satuan SI modulus Bulk B = Pa = kg m⁻¹ s⁻².',
      },
    ],
  },
  3: {
    questionNumber: 3,
    topic: 'Pengukuran dan Angka Penting',
    narratorTopic: 'pengukuran dan angka penting',
    maxScore: 8,
    questionText:
      'Diameter luar pipa (D_luar) diukur jangka sorong ketelitian 0,05 mm (garis skala nonius ke-6 berimpit pada gambar jangka sorong skala utama 4,1 cm). Tebal dinding pipa (t) diukur mikrometer sekrup 2,45 mm, dan panjang pipa 10,0 cm. (a) Tentukan nilai D_luar dalam satuan cm dan mm beserta ketidakpastian mutlaknya (Δx = ½ × NST). (b) Hitunglah diameter dalam pipa D_dalam = D_luar - 2t dalam satuan yang sama dengan aturan angka penting.',
    solutionSummary:
      '(a) Skala utama = 4,1 cm = 41,0 mm; nonius = 6 × 0,05 = 0,30 mm; D_luar = 41,30 mm = 4,130 cm; Δx = ±0,025 mm (±0,0025 cm). (b) D_dalam = 41,30 mm - 2(2,45 mm) = 41,30 - 4,90 = 36,40 mm = 3,640 cm (2 angka desimal dalam mm). Panjang pipa 10,0 cm tidak digunakan.',
    correctionNotes:
      'Toleransi penulisan satuan boleh diterima jika konversi benar. Jika hasil akhir diameter dalam benar (36,40 mm atau 3,640 cm) dan terdapat langkah minimal berupa rumus/substitusi yang relevan, berikan 8 poin penuh.',
    aspects: [
      {
        aspectId: 'q3_skala_utama',
        aspectName: 'Skala utama',
        maxPoints: 2,
        criteria: 'Membaca 4,1 cm atau 41,0 mm dengan benar.',
      },
      {
        aspectId: 'q3_skala_nonius',
        aspectName: 'Skala nonius',
        maxPoints: 2,
        criteria:
          'Menghitung 6 × 0,05 mm = 0,30 mm dan memperoleh D_luar = 41,30 mm (atau 4,130 cm).',
      },
      {
        aspectId: 'q3_ketidakpastian',
        aspectName: 'Ketidakpastian',
        maxPoints: 2,
        criteria:
          'Menggunakan Δx = ½ × NST dan memperoleh ±0,025 mm (atau ±0,0025 cm).',
      },
      {
        aspectId: 'q3_diameter_dalam',
        aspectName: 'Diameter dalam',
        maxPoints: 2,
        criteria:
          'Substitusi D_dalam = D_luar - 2t dan hasil 36,40 mm (atau 3,640 cm) dengan pembulatan angka penting yang tepat.',
      },
    ],
  },
  4: {
    questionNumber: 4,
    topic: 'Gerak Lurus Beraturan',
    narratorTopic: 'gerak lurus beraturan',
    maxScore: 8,
    questionText:
      'Dua unit Kereta Otonom A dan B beroperasi pada lintasan rel lurus ganda sepanjang 1.200 m antara Terminal Barat (x = 0 m) dan Terminal Timur (x = 1.200 m). Pada t = 0 s, Kereta A berangkat dari Terminal Barat menuju Timur dengan kecepatan konstan 18 m/s, dan Kereta B berangkat dari Terminal Timur menuju Barat dengan kelajuan konstan 12 m/s. Tuliskan persamaan fungsi posisi terhadap waktu x_A(t) untuk Kereta A dan x_B(t) untuk Kereta B dengan acuan titik nol di Terminal Barat.',
    solutionSummary:
      'Kereta A: x₀A = 0 m, vA = +18 m/s → x_A(t) = 18t (m). Kereta B: x₀B = 1.200 m, vB = -12 m/s → x_B(t) = 1.200 - 12t (m) atau 1.200 + (-12)t.',
    correctionNotes:
      'Tanda negatif pada kecepatan Kereta B penting karena arah gerak menuju Terminal Barat. Jika siswa menulis x_B(t) = 1.200 + (-12)t, nilainya sama dan harus diterima. Pemeriksaan berpapasan t = 40 s / x = 720 m bersifat opsional.',
    aspects: [
      {
        aspectId: 'q4_kereta_a',
        aspectName: 'Kereta A',
        maxPoints: 4,
        criteria:
          'Menentukan x₀A = 0 dan vA = +18 m/s; persamaan x_A(t) = 18t.',
      },
      {
        aspectId: 'q4_kereta_b',
        aspectName: 'Kereta B',
        maxPoints: 4,
        criteria:
          'Menentukan x₀B = 1.200 m dan vB = -12 m/s; persamaan x_B(t) = 1.200 - 12t.',
      },
    ],
  },
  5: {
    questionNumber: 5,
    topic: 'Gerak Lurus dan Pengereman',
    narratorTopic: 'gerak lurus dan pengereman',
    maxScore: 8,
    questionText:
      'Sebuah mobil uji keselamatan melaju dengan kelajuan konstan v₀ = 108 km/jam (30 m/s). Pada jarak 95 m di depan mobil, sensor mendeteksi balok beton. Sistem AEB memiliki waktu reaksi t_reaksi = 0,6 s sebelum rem aktif, lalu mobil mengalami perlambatan konstan a = -6,0 m/s² hingga berhenti. Hitung total jarak henti mobil, simpulkan apakah mobil berhenti aman sebelum menabrak balok beton, serta hitung sisa jarak aman (margin keselamatan).',
    solutionSummary:
      's_reaksi = v₀ × t_reaksi = 30 × 0,6 = 18 m. s_rem dari v² = v₀² + 2as → 0 = 900 - 12·s_rem → s_rem = 75 m. s_total = 18 + 75 = 93 m. Karena 93 m < 95 m, mobil berhenti dengan aman sebelum menabrak balok dengan margin keselamatan = 95 - 93 = 2 m.',
    correctionNotes:
      'Jika siswa menggunakan cara grafik luas trapesium v-t (½ × (0,6 + 5,6) × 30 = 93 m) atau GLBB langsung per fase dan memperoleh s_total = 93 m serta margin 2 m aman, berikan poin penuh sesuai ketentuan umum.',
    aspects: [
      {
        aspectId: 'q5_reaksi',
        aspectName: 'Jarak reaksi',
        maxPoints: 2,
        criteria: 'Menggunakan s = v·t dan memperoleh s_reaksi = 18 m.',
      },
      {
        aspectId: 'q5_pengereman',
        aspectName: 'Jarak pengereman',
        maxPoints: 2,
        criteria:
          'Menggunakan v² = v₀² + 2as (atau rumus GLBB setara) dan memperoleh s_rem = 75 m.',
      },
      {
        aspectId: 'q5_total',
        aspectName: 'Jarak total',
        maxPoints: 2,
        criteria: 'Menjumlahkan 18 m + 75 m = 93 m.',
      },
      {
        aspectId: 'q5_kesimpulan',
        aspectName: 'Kesimpulan keselamatan',
        maxPoints: 2,
        criteria:
          'Membandingkan 93 m dengan 95 m, memperoleh margin keselamatan 2 m, dan menyimpulkan aman.',
      },
    ],
  },
};
