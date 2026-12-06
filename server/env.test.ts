import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAppUrl,
  getDefaultSpreadsheetId,
  getDriveRootFolderName,
  getEnvReadinessFlags,
  getGeminiApiKey,
  getSessionSecret,
} from './env.ts';

test('env parsing strips quotes, ignores MY_* placeholders, and normalizes URLs', () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevAppUrl = process.env.APP_URL;
  const prevSheet = process.env.GOOGLE_SPREADSHEET_ID;
  const prevFolder = process.env.GOOGLE_DRIVE_FOLDER_NAME;
  const prevEncKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  const prevSess = process.env.SESSION_SECRET;

  try {
    process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
    assert.equal(getGeminiApiKey(), '');

    process.env.GEMINI_API_KEY = ' "test-key-value" ';
    assert.equal(getGeminiApiKey(), 'test-key-value');

    process.env.APP_URL = 'scan-esai.vercel.app/';
    assert.equal(getAppUrl(), 'https://scan-esai.vercel.app');

    process.env.APP_URL = 'localhost:3000/';
    assert.equal(getAppUrl(), 'http://localhost:3000');

    process.env.GOOGLE_SPREADSHEET_ID =
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0';
    assert.equal(getDefaultSpreadsheetId(), '1AbCdEfGhIjKlMnOpQrStUvWxYz');

    delete process.env.GOOGLE_DRIVE_FOLDER_NAME;
    assert.equal(getDriveRootFolderName(), 'SCAN-ESAI FISIKA KELAS X');

    process.env.GOOGLE_DRIVE_FOLDER_NAME = "'ARSIP FISIKA X'";
    assert.equal(getDriveRootFolderName(), 'ARSIP FISIKA X');

    delete process.env.SESSION_SECRET;
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'abc123enc';
    assert.equal(getSessionSecret(), 'abc123enc');

    const flags = getEnvReadinessFlags();
    assert.equal(flags.geminiApiKey, true);
    assert.equal(flags.googleSpreadsheetId, true);
    assert.equal(flags.appUrl, true);
  } finally {
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevSheet === undefined) delete process.env.GOOGLE_SPREADSHEET_ID;
    else process.env.GOOGLE_SPREADSHEET_ID = prevSheet;
    if (prevFolder === undefined) delete process.env.GOOGLE_DRIVE_FOLDER_NAME;
    else process.env.GOOGLE_DRIVE_FOLDER_NAME = prevFolder;
    if (prevEncKey === undefined) delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
    else process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = prevEncKey;
    if (prevSess === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSess;
  }
});
