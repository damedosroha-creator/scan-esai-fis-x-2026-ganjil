import type { ClassCode } from '../src/types/grading.ts';
import { getDriveRootFolderName } from './env.ts';

export const DRIVE_ROOT_FOLDER_NAME = getDriveRootFolderName();

async function driveFetchWithRetry(
  url: string,
  accessToken: string,
  options: RequestInit = {},
  maxAttempts = 4
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(options.headers || {}),
        },
      });
      if (
        (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503) &&
        attempt < maxAttempts
      ) {
        const delay = 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts) throw err;
      const delay = 600 * Math.pow(2, attempt - 1);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

async function driveJson(
  url: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<any> {
  const res = await driveFetchWithRetry(url, accessToken, {
    ...options,
    headers: {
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
  if (!res.ok) {
    const err = new Error(
      data?.error?.message || `Google Drive API error (${res.status})`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const safeName = escapeDriveQueryLiteral(folderName);
  const parentClause = parentId
    ? ` and '${escapeDriveQueryLiteral(parentId)}' in parents`
    : " and 'root' in parents";
  const query = `name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentClause}`;

  const searchRes = await driveJson(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query
    )}&fields=files(id,name)&pageSize=5`,
    accessToken
  );

  if (Array.isArray(searchRes.files) && searchRes.files.length > 0) {
    return searchRes.files[0].id;
  }

  const body: Record<string, unknown> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    body.parents = [parentId];
  }

  const created = await driveJson(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
  return created.id;
}

/**
 * Ensures folder hierarchy:
 * SCAN-ESAI FISIKA KELAS X / <ClassCode> / <Student Name>
 */
export async function ensureStudentDriveFolderHierarchy(params: {
  accessToken: string;
  classCode: ClassCode;
  studentName: string;
}): Promise<{
  rootFolderId: string;
  classFolderId: string;
  studentFolderId: string;
  folderPath: string;
}> {
  const { accessToken, classCode, studentName } = params;
  const rootFolderId = await findOrCreateFolder(
    accessToken,
    DRIVE_ROOT_FOLDER_NAME
  );
  const classFolderId = await findOrCreateFolder(
    accessToken,
    classCode,
    rootFolderId
  );
  const studentFolderId = await findOrCreateFolder(
    accessToken,
    studentName,
    classFolderId
  );
  return {
    rootFolderId,
    classFolderId,
    studentFolderId,
    folderPath: `${DRIVE_ROOT_FOLDER_NAME}/${classCode}/${studentName}`,
  };
}

export async function findDriveFileByPhotoId(params: {
  accessToken: string;
  photoId: string;
  folderId?: string;
}): Promise<{ id: string; webViewLink: string; name: string } | null> {
  const { accessToken, photoId, folderId } = params;
  const folderClause = folderId
    ? ` and '${escapeDriveQueryLiteral(folderId)}' in parents`
    : '';
  const query = `appProperties has { key='photoId' and value='${escapeDriveQueryLiteral(
    photoId
  )}' } and trashed=false${folderClause}`;

  const res = await driveJson(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query
    )}&fields=files(id,name,webViewLink)&pageSize=5`,
    accessToken
  );

  if (Array.isArray(res.files) && res.files.length > 0) {
    const f = res.files[0];
    return {
      id: f.id,
      name: f.name,
      webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
    };
  }
  return null;
}

export interface DrivePhotoMetadataParams {
  studentId: string;
  studentName: string;
  classCode: ClassCode;
  photoId: string;
  uploadedAt: string;
  ocrStatus: string;
  gradingStatus: string;
}

export async function initDriveResumableUpload(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  metadata: DrivePhotoMetadataParams;
}): Promise<{
  alreadyExists: boolean;
  file?: { id: string; webViewLink: string; name: string };
  resumableSessionUri?: string;
  folderId: string;
  folderPath: string;
}> {
  const { accessToken, fileName, mimeType, totalBytes, metadata } = params;
  const hierarchy = await ensureStudentDriveFolderHierarchy({
    accessToken,
    classCode: metadata.classCode,
    studentName: metadata.studentName,
  });

  // Idempotent check to prevent duplicate files on retry
  const existing = await findDriveFileByPhotoId({
    accessToken,
    photoId: metadata.photoId,
    folderId: hierarchy.studentFolderId,
  });
  if (existing) {
    return {
      alreadyExists: true,
      file: existing,
      folderId: hierarchy.studentFolderId,
      folderPath: hierarchy.folderPath,
    };
  }

  const driveMetadata = {
    name: `${metadata.classCode}_${metadata.studentName}_${fileName}`,
    parents: [hierarchy.studentFolderId],
    description: `Scan Esai Fisika X | Murid: ${metadata.studentName} (${metadata.classCode}) | ID: ${metadata.studentId} | Foto: ${metadata.photoId}`,
    appProperties: {
      studentId: metadata.studentId,
      studentName: metadata.studentName.slice(0, 100),
      classCode: metadata.classCode,
      photoId: metadata.photoId,
      uploadedAt: metadata.uploadedAt,
      ocrStatus: metadata.ocrStatus,
      gradingStatus: metadata.gradingStatus,
    },
  };

  const initRes = await driveFetchWithRetry(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(totalBytes),
      },
      body: JSON.stringify(driveMetadata),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`Gagal memulai sesi upload Drive: ${errText}`);
  }

  const resumableSessionUri = initRes.headers.get('location');
  if (!resumableSessionUri) {
    throw new Error('Google Drive tidak mengembalikan URI sesi resumable upload.');
  }

  return {
    alreadyExists: false,
    resumableSessionUri,
    folderId: hierarchy.studentFolderId,
    folderPath: hierarchy.folderPath,
  };
}

export async function uploadDriveResumableChunk(params: {
  resumableSessionUri: string;
  chunkBuffer: Buffer;
  startByte: number;
  endByte: number;
  totalBytes: number;
  mimeType: string;
}): Promise<
  | { status: 'incomplete'; nextByte: number }
  | { status: 'complete'; file: { id: string; name: string; webViewLink: string } }
> {
  const {
    resumableSessionUri,
    chunkBuffer,
    startByte,
    endByte,
    totalBytes,
    mimeType,
  } = params;

  const res = await fetch(resumableSessionUri, {
    method: 'PUT',
    headers: {
      'Content-Type': mimeType,
      'Content-Length': String(chunkBuffer.length),
      'Content-Range': `bytes ${startByte}-${endByte}/${totalBytes}`,
    },
    body: new Uint8Array(chunkBuffer),
  });

  if (res.status === 308) {
    const rangeHeader = res.headers.get('range');
    let nextByte = endByte + 1;
    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=\d+-(\d+)/);
      if (m) nextByte = Number(m[1]) + 1;
    }
    return { status: 'incomplete', nextByte };
  }

  if (res.status === 200 || res.status === 201) {
    const data = (await res.json()) as {
      id: string;
      name: string;
      webViewLink?: string;
    };
    return {
      status: 'complete',
      file: {
        id: data.id,
        name: data.name,
        webViewLink:
          data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
      },
    };
  }

  const text = await res.text();
  throw new Error(`Upload chunk ke Google Drive gagal (${res.status}): ${text}`);
}

export async function uploadPhotoToGoogleDriveResumable(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  studentId: string;
  studentName: string;
  classCode: ClassCode;
  photoId: string;
  uploadedAt?: string;
  ocrStatus?: string;
  gradingStatus?: string;
}): Promise<{ id: string; webViewLink: string; folderPath: string }> {
  const init = await initDriveResumableUpload({
    accessToken: params.accessToken,
    fileName: params.fileName,
    mimeType: params.mimeType,
    totalBytes: params.buffer.length,
    metadata: {
      studentId: params.studentId,
      studentName: params.studentName,
      classCode: params.classCode,
      photoId: params.photoId,
      uploadedAt: params.uploadedAt ?? new Date().toISOString(),
      ocrStatus: params.ocrStatus ?? 'Menunggu',
      gradingStatus: params.gradingStatus ?? 'Menunggu',
    },
  });

  if (init.alreadyExists && init.file) {
    return {
      id: init.file.id,
      webViewLink: init.file.webViewLink,
      folderPath: init.folderPath,
    };
  }

  const result = await uploadDriveResumableChunk({
    resumableSessionUri: init.resumableSessionUri!,
    chunkBuffer: params.buffer,
    startByte: 0,
    endByte: params.buffer.length - 1,
    totalBytes: params.buffer.length,
    mimeType: params.mimeType,
  });

  if (result.status !== 'complete') {
    throw new Error('Upload resumable ke Google Drive belum selesai.');
  }

  return {
    id: result.file.id,
    webViewLink: result.file.webViewLink,
    folderPath: init.folderPath,
  };
}

export async function updateDriveFileMetadata(params: {
  accessToken: string;
  fileId: string;
  ocrStatus: string;
  gradingStatus: string;
}): Promise<void> {
  await driveJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(params.fileId)}`,
    params.accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({
        appProperties: {
          ocrStatus: params.ocrStatus,
          gradingStatus: params.gradingStatus,
        },
      }),
    }
  );
}

export async function listDrivePhotos(params: {
  accessToken: string;
  studentId?: string;
  classCode?: string;
}): Promise<
  Array<{
    id: string;
    name: string;
    webViewLink?: string;
    thumbnailLink?: string;
    createdTime?: string;
    size?: string;
    appProperties?: Record<string, string>;
  }>
> {
  const parts = ["trashed=false", "mimeType != 'application/vnd.google-apps.folder'"];
  if (params.studentId) {
    parts.push(
      `appProperties has { key='studentId' and value='${escapeDriveQueryLiteral(
        params.studentId
      )}' }`
    );
  }
  if (params.classCode) {
    parts.push(
      `appProperties has { key='classCode' and value='${escapeDriveQueryLiteral(
        params.classCode
      )}' }`
    );
  }

  const query = encodeURIComponent(parts.join(' and '));
  const data = await driveJson(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,webViewLink,thumbnailLink,createdTime,size,appProperties)&orderBy=createdTime desc&pageSize=100`,
    params.accessToken
  );
  return Array.isArray(data.files) ? data.files : [];
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    }
  );
}

export async function trashAllDrivePhotosForStudent(
  accessToken: string,
  studentId: string
): Promise<number> {
  const files = await listDrivePhotos({ accessToken, studentId });
  let count = 0;
  for (const f of files) {
    await deleteDriveFile(accessToken, f.id);
    count += 1;
  }
  return count;
}
