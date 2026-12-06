import 'dotenv/config';

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || /^MY_[A-Z0-9_]+$/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export function getGeminiApiKey(): string {
  return cleanEnvValue(process.env.GEMINI_API_KEY);
}

export function getAppUrl(): string {
  const cleaned = cleanEnvValue(process.env.APP_URL).replace(/\/+$/, '');
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleaned);
  return `${isLocal ? 'http' : 'https'}://${cleaned}`;
}

export function getDatabaseUrl(): string {
  return cleanEnvValue(process.env.DATABASE_URL);
}

export function getGoogleClientId(): string {
  return cleanEnvValue(process.env.GOOGLE_CLIENT_ID);
}

export function getGoogleClientSecret(): string {
  return cleanEnvValue(process.env.GOOGLE_CLIENT_SECRET);
}

export function getGoogleRedirectUri(): string {
  return cleanEnvValue(process.env.GOOGLE_REDIRECT_URI);
}

export function getGoogleTokenEncryptionKey(): string {
  return cleanEnvValue(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY);
}

export function getSessionSecret(): string {
  return (
    cleanEnvValue(process.env.SESSION_SECRET) || getGoogleTokenEncryptionKey()
  );
}

export function getDefaultSpreadsheetId(): string {
  const raw = cleanEnvValue(process.env.GOOGLE_SPREADSHEET_ID);
  if (!raw) return '';
  const urlMatch = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return urlMatch ? urlMatch[1] : raw;
}

export function getDriveRootFolderName(): string {
  return (
    cleanEnvValue(process.env.GOOGLE_DRIVE_FOLDER_NAME) ||
    'SCAN-ESAI FISIKA KELAS X'
  );
}

export interface EnvReadinessFlags {
  geminiApiKey: boolean;
  appUrl: boolean;
  databaseUrl: boolean;
  googleClientId: boolean;
  googleClientSecret: boolean;
  googleRedirectUri: boolean;
  googleTokenEncryptionKey: boolean;
  googleSpreadsheetId: boolean;
}

export function getEnvReadinessFlags(): EnvReadinessFlags {
  return {
    geminiApiKey: Boolean(getGeminiApiKey()),
    appUrl: Boolean(getAppUrl()),
    databaseUrl: Boolean(getDatabaseUrl()),
    googleClientId: Boolean(getGoogleClientId()),
    googleClientSecret: Boolean(getGoogleClientSecret()),
    googleRedirectUri: Boolean(getGoogleRedirectUri()),
    googleTokenEncryptionKey: Boolean(getGoogleTokenEncryptionKey()),
    googleSpreadsheetId: Boolean(getDefaultSpreadsheetId()),
  };
}
