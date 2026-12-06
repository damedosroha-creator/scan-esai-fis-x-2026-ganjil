import { QUESTION_NUMBERS } from '../src/data/physicsRubric.ts';
import { CLASS_LIST, STUDENTS_BY_CLASS } from '../src/data/students.ts';
import type {
  ActivityLogEntry,
  AppDatabase,
  GoogleSheetsConfig,
  StudentRecord,
} from '../src/types/grading.ts';
import { formatPdfScoreCell } from '../src/utils/scoring.ts';

const REKAP_HEADERS = [
  'NO',
  'NAMA MURID',
  'KELAS',
  'SKOR ESAI NO 1',
  'SKOR ESAI NO 2',
  'SKOR ESAI NO 3',
  'SKOR ESAI NO 4',
  'SKOR ESAI NO 5',
  'TOTAL ESAI (40)',
  'NILAI (100)',
  'STATUS',
  'RIWAYAT KOREKSI GURU',
  'WAKTU SINKRONISASI',
  'FOTO & TAUTAN DRIVE',
];

const DETAIL_HEADERS = [
  'ID MURID',
  'NAMA MURID',
  'KELAS',
  'NO SOAL',
  'MATERI',
  'SKOR',
  'SKOR AI',
  'STATUS REVIEW',
  'ASPEK RUBRIK TERPENUHI',
  'HASIL OCR',
  'ALASAN SKOR',
  'REFERENSI FOTO',
  'WAKTU PROSES',
];

const LOG_HEADERS = [
  'WAKTU',
  'AKSI',
  'KELAS',
  'NAMA MURID',
  'RINCIAN',
];

async function sheetsFetch(
  url: string,
  accessToken: string,
  options: RequestInit = {},
  maxAttempts = 4
): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
      });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }
      if (
        (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503) &&
        attempt < maxAttempts
      ) {
        const delay = 700 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      if (!res.ok) {
        const errMsg =
          data?.error?.message || `Google Sheets API error (${res.status})`;
        const err = new Error(errMsg) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (err: unknown) {
      lastErr = err;
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: number }).status)
          : 0;
      if (status > 0 && status < 429 && status !== 408) {
        throw err;
      }
      if (attempt === maxAttempts) {
        throw err;
      }
      const delay = 700 * Math.pow(2, attempt - 1);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

function summarizeManualEditHistory(record: StudentRecord): string {
  const notes: string[] = [];
  for (const qNum of QUESTION_NUMBERS) {
    const q = record.questions[qNum];
    if (q.manualEdit) {
      notes.push(
        `S${qNum}: ${q.manualEdit.previousAiScore}->${q.manualEdit.newScore} (${q.manualEdit.note})`
      );
    }
  }
  return notes.length > 0 ? notes.join(' | ') : '-';
}

function summarizePhotoDriveRefs(record: StudentRecord): string {
  if (record.photos.length === 0) return '-';
  return record.photos
    .map((p, idx) => `${idx + 1}. ${p.driveWebViewLink || p.fileName}`)
    .join(' | ');
}

function buildStudentRekapRow(
  record: StudentRecord,
  syncTimestamp: string
): (string | number)[] {
  return [
    record.student.no,
    record.student.name,
    record.student.classCode,
    formatPdfScoreCell(record.questions[1].score),
    formatPdfScoreCell(record.questions[2].score),
    formatPdfScoreCell(record.questions[3].score),
    formatPdfScoreCell(record.questions[4].score),
    formatPdfScoreCell(record.questions[5].score),
    formatPdfScoreCell(record.totalPoints),
    formatPdfScoreCell(record.grade100),
    record.status,
    summarizeManualEditHistory(record),
    record.lastUpdatedAt ? syncTimestamp : '-',
    summarizePhotoDriveRefs(record),
  ];
}

export async function createPhysicsSpreadsheet(
  accessToken: string,
  title: string,
  db: AppDatabase,
  connectedEmail?: string
): Promise<GoogleSheetsConfig> {
  const sheetTitles = [
    ...CLASS_LIST.map((c) => `REKAP ${c}`),
    'DETAIL KOREKSI',
    'LOG AKTIVITAS',
  ];

  const created = await sheetsFetch(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          title: title || 'DAFTAR NILAI ESAI FISIKA KELAS X',
        },
        sheets: sheetTitles.map((t) => ({
          properties: {
            title: t,
            gridProperties: { frozenRowCount: 1 },
          },
        })),
      }),
    }
  );

  const config: GoogleSheetsConfig = {
    spreadsheetId: created.spreadsheetId,
    spreadsheetTitle: created.properties?.title || title,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    connectedEmail,
    lastSyncedAt: new Date().toISOString(),
  };

  await syncAllSheetsData(accessToken, config.spreadsheetId, db);
  return config;
}

export async function ensureRequiredSheetsExist(
  accessToken: string,
  spreadsheetId: string
): Promise<GoogleSheetsConfig> {
  const meta = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties`,
    accessToken
  );

  const existingTitles = new Set<string>(
    (meta.sheets || []).map((s: any) => s.properties?.title)
  );
  const required = [
    ...CLASS_LIST.map((c) => `REKAP ${c}`),
    'DETAIL KOREKSI',
    'LOG AKTIVITAS',
  ];

  const requests = required
    .filter((t) => !existingTitles.has(t))
    .map((t) => ({
      addSheet: {
        properties: {
          title: t,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    }));

  if (requests.length > 0) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );
  }

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.properties?.title || 'Spreadsheet Nilai Fisika X',
    spreadsheetUrl:
      meta.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
  };
}

export async function listUserSpreadsheets(
  accessToken: string
): Promise<Array<{ id: string; name: string; webViewLink?: string; modifiedTime?: string }>> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink,modifiedTime)&orderBy=modifiedTime desc&pageSize=25`;
  const data = await sheetsFetch(url, accessToken);
  return Array.isArray(data.files) ? data.files : [];
}

export async function readSheetsSnapshot(
  accessToken: string,
  spreadsheetId: string
): Promise<Record<string, (string | number)[][]>> {
  const ranges = CLASS_LIST.map((c) => `'REKAP ${c}'!A1:N60`)
    .map((r) => `ranges=${encodeURIComponent(r)}`)
    .join('&');
  const data = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchGet?${ranges}`,
    accessToken
  );
  const out: Record<string, (string | number)[][]> = {};
  for (const vr of data.valueRanges || []) {
    out[vr.range] = vr.values || [];
  }
  return out;
}

export async function syncAllSheetsData(
  accessToken: string,
  spreadsheetId: string,
  db: AppDatabase
): Promise<void> {
  const syncTimestamp = new Date().toISOString();
  const valueRanges: Array<{ range: string; values: (string | number)[][] }> = [];

  for (const classCode of CLASS_LIST) {
    const rows = STUDENTS_BY_CLASS[classCode].map((s) =>
      buildStudentRekapRow(db.students[s.id], syncTimestamp)
    );
    valueRanges.push({
      range: `'REKAP ${classCode}'!A1:N${rows.length + 1}`,
      values: [REKAP_HEADERS, ...rows],
    });
  }

  const detailRows: (string | number)[][] = [];
  for (const classCode of CLASS_LIST) {
    for (const s of STUDENTS_BY_CLASS[classCode]) {
      const rec = db.students[s.id];
      if (!rec) continue;
      for (const qNum of QUESTION_NUMBERS) {
        const q = rec.questions[qNum];
        if (!q.recognized && q.score === null && rec.photos.length === 0) continue;
        const aspectSummary = q.aspects
          .map((a) => `${a.aspectName}: ${a.awardedPoints}/${a.maxPoints}`)
          .join(' | ');
        const photoRefs = rec.photos
          .filter((p) => q.sourcePhotoIds.includes(p.id))
          .map((p) => p.driveWebViewLink || p.fileName)
          .join(', ');
        detailRows.push([
          s.id,
          s.name,
          s.classCode,
          qNum,
          q.topic,
          formatPdfScoreCell(q.score),
          formatPdfScoreCell(q.aiScore),
          q.indicator,
          aspectSummary,
          q.ocrText.slice(0, 1000),
          q.reasoning,
          photoRefs || '-',
          rec.lastUpdatedAt || '-',
        ]);
      }
    }
  }

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/'DETAIL KOREKSI'!A:M:clear`,
    accessToken,
    { method: 'POST', body: '{}' }
  );

  valueRanges.push({
    range: `'DETAIL KOREKSI'!A1:M${detailRows.length + 1}`,
    values: [DETAIL_HEADERS, ...detailRows],
  });

  const logRows: (string | number)[][] = db.activityLogs
    .slice(0, 200)
    .map((l: ActivityLogEntry) => [
      l.timestamp,
      l.action,
      l.classCode,
      l.studentName,
      l.detail,
    ]);

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/'LOG AKTIVITAS'!A:E:clear`,
    accessToken,
    { method: 'POST', body: '{}' }
  );

  valueRanges.push({
    range: `'LOG AKTIVITAS'!A1:E${logRows.length + 1}`,
    values: [LOG_HEADERS, ...logRows],
  });

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueRanges,
      }),
    }
  );
}

export async function syncSingleStudentToSheets(
  accessToken: string,
  spreadsheetId: string,
  record: StudentRecord,
  recentLogs: ActivityLogEntry[]
): Promise<void> {
  const syncTimestamp = new Date().toISOString();
  const rowIndex = record.student.no + 1;
  const sheetName = `REKAP ${record.student.classCode}`;
  const rowValues = buildStudentRekapRow(record, syncTimestamp);

  const logRows = recentLogs.slice(0, 200).map((l) => [
    l.timestamp,
    l.action,
    l.classCode,
    l.studentName,
    l.detail,
  ]);

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `'${sheetName}'!A${rowIndex}:N${rowIndex}`,
            values: [rowValues],
          },
          {
            range: `'LOG AKTIVITAS'!A1:E${logRows.length + 1}`,
            values: [LOG_HEADERS, ...logRows],
          },
        ],
      }),
    }
  );
}
