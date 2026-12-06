import crypto from 'crypto';
import { getGoogleTokenEncryptionKey, getSessionSecret } from './env.ts';

// Ephemeral per-process fallback key if env secret is not set in local preview
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function deriveKey(rawSecret: string | undefined): Buffer {
  if (!rawSecret || !rawSecret.trim()) {
    return EPHEMERAL_FALLBACK_KEY;
  }
  const trimmed = rawSecret.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

export function getEncryptionKey(): Buffer {
  return deriveKey(getGoogleTokenEncryptionKey());
}

export function getSessionSigningKey(): Buffer {
  return deriveKey(getSessionSecret());
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(encoded: string | null | undefined): string | null {
  if (!encoded) return null;
  const parts = encoded.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivStr, tagStr, cipherStr] = parts;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivStr, 'base64url');
    const tag = Buffer.from(tagStr, 'base64url');
    const ciphertext = Buffer.from(cipherStr, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function signTokenValue(value: string): string {
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(value)
    .digest('base64url');
  return `${value}.${sig}`;
}

export function verifySignedTokenValue(signedValue: string | undefined): string | null {
  if (!signedValue) return null;
  const lastDot = signedValue.lastIndexOf('.');
  if (lastDot <= 0) return null;
  const raw = signedValue.slice(0, lastDot);
  const providedSig = signedValue.slice(lastDot + 1);
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(raw)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  return raw;
}
