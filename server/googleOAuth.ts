import crypto from 'crypto';
import type express from 'express';
import {
  decryptSecret,
  encryptSecret,
  signTokenValue,
  verifySignedTokenValue,
} from './crypto.ts';
import {
  deleteOAuthSession,
  getOAuthSession,
  upsertOAuthSession,
} from './db.ts';
import {
  getAppUrl,
  getGoogleClientId,
  getGoogleClientSecret,
  getGoogleRedirectUri as getEnvRedirectUri,
} from './env.ts';

export const OAUTH_SESSION_COOKIE = 'scan_esai_sid';
export const OAUTH_STATE_COOKIE = 'scan_esai_oauth_state';

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

export function isServerOAuthConfigured(): boolean {
  return Boolean(getGoogleClientId() && getGoogleClientSecret());
}

export function isRequestHttps(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http');
  return proto.includes('https');
}

export function getRequestBaseUrl(req: express.Request): string {
  const configuredAppUrl = getAppUrl();
  if (configuredAppUrl) {
    return configuredAppUrl;
  }
  const proto = isRequestHttps(req) ? 'https' : 'http';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
  return `${proto}://${host}`;
}

export function getGoogleRedirectUri(req: express.Request): string {
  const explicit = getEnvRedirectUri();
  if (explicit) return explicit;
  return `${getRequestBaseUrl(req)}/api/auth/google/callback`;
}

export function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

function buildCookieString(
  name: string,
  value: string,
  req: express.Request,
  maxAgeSeconds: number
): string {
  const secure = isRequestHttps(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=Lax');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setSignedCookie(
  res: express.Response,
  req: express.Request,
  name: string,
  rawValue: string,
  maxAgeSeconds: number
): void {
  const signed = signTokenValue(rawValue);
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = buildCookieString(name, signed, req, maxAgeSeconds);
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else if (typeof existing === 'string') {
    res.setHeader('Set-Cookie', [existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', cookieHeader);
  }
}

export function clearCookie(
  res: express.Response,
  req: express.Request,
  name: string
): void {
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = buildCookieString(name, '', req, 0);
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else if (typeof existing === 'string') {
    res.setHeader('Set-Cookie', [existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', cookieHeader);
  }
}

export function verifySameOriginCsrf(req: express.Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser or same-origin navigation
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host === host) return true;
    const customHdr = req.headers['x-requested-with'];
    if (customHdr === 'ScanEsaiFisika') return true;
    return false;
  } catch {
    return false;
  }
}

export function buildGoogleOAuthAuthorizeUrl(
  req: express.Request,
  state: string
): string {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('GOOGLE_CLIENT_ID belum dikonfigurasi di environment server.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getGoogleRedirectUri(req),
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeCodeAndCreateSession(
  req: express.Request,
  code: string
): Promise<{ sessionId: string; email: string }> {
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!clientId || !clientSecret) {
    throw new Error(
      'GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET harus diisi pada Environment Variables server.'
    );
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: getGoogleRedirectUri(req),
      grant_type: 'authorization_code',
    }).toString(),
  });

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description ||
        tokenData.error ||
        'Gagal menukarkan authorization code Google OAuth.'
    );
  }

  const profileRes = await fetch(
    'https://www.googleapis.com/oauth2/v2/userinfo',
    {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    }
  );
  const profile = (await profileRes.json()) as { email?: string };
  const email = profile.email || 'akun-google@terhubung';

  const sessionId = `sid_${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = new Date(
    Date.now() + (tokenData.expires_in ?? 3500) * 1000
  ).toISOString();

  await upsertOAuthSession({
    sessionId,
    userEmail: email,
    encryptedRefreshToken: tokenData.refresh_token
      ? encryptSecret(tokenData.refresh_token)
      : null,
    encryptedAccessToken: encryptSecret(tokenData.access_token),
    tokenExpiresAt: expiresAt,
    scope: tokenData.scope ?? GOOGLE_OAUTH_SCOPES.join(' '),
    updatedAt: new Date().toISOString(),
  });

  return { sessionId, email };
}

async function refreshAccessTokenForSession(
  sessionId: string,
  refreshToken: string,
  email: string,
  scope: string | null
): Promise<string> {
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!clientId || !clientSecret) {
    throw new Error('Kredensial Google OAuth tidak tersedia untuk refresh token.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        'Sesi Google telah kedaluwarsa. Silakan hubungkan kembali akun Google.'
    );
  }

  const expiresAt = new Date(
    Date.now() + (data.expires_in ?? 3500) * 1000
  ).toISOString();

  await upsertOAuthSession({
    sessionId,
    userEmail: email,
    encryptedRefreshToken: null,
    encryptedAccessToken: encryptSecret(data.access_token),
    tokenExpiresAt: expiresAt,
    scope,
    updatedAt: new Date().toISOString(),
  });

  return data.access_token;
}

export interface ResolvedGoogleAuth {
  accessToken: string | null;
  email: string | null;
  authMode: 'server_oauth' | 'bearer' | 'none';
  sessionId?: string;
}

export async function resolveGoogleAuthForRequest(
  req: express.Request
): Promise<ResolvedGoogleAuth> {
  // 1. Check Bearer header (supports AI Studio client Firebase OAuth fallback)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length > 0) {
      return {
        accessToken: token,
        email: null,
        authMode: 'bearer',
      };
    }
  }

  // 2. Check HttpOnly signed session cookie
  const cookies = parseCookies(req);
  const rawSidCookie = cookies[OAUTH_SESSION_COOKIE];
  const sessionId = verifySignedTokenValue(rawSidCookie);
  if (!sessionId) {
    return { accessToken: null, email: null, authMode: 'none' };
  }

  const session = await getOAuthSession(sessionId);
  if (!session) {
    return { accessToken: null, email: null, authMode: 'none' };
  }

  const accessToken = decryptSecret(session.encryptedAccessToken);
  const refreshToken = decryptSecret(session.encryptedRefreshToken);
  const expiresMs = session.tokenExpiresAt
    ? new Date(session.tokenExpiresAt).getTime()
    : 0;
  const needsRefresh = !accessToken || Date.now() >= expiresMs - 60_000;

  if (!needsRefresh && accessToken) {
    return {
      accessToken,
      email: session.userEmail,
      authMode: 'server_oauth',
      sessionId,
    };
  }

  if (refreshToken) {
    try {
      const freshToken = await refreshAccessTokenForSession(
        sessionId,
        refreshToken,
        session.userEmail,
        session.scope
      );
      return {
        accessToken: freshToken,
        email: session.userEmail,
        authMode: 'server_oauth',
        sessionId,
      };
    } catch {
      return {
        accessToken: null,
        email: session.userEmail,
        authMode: 'none',
        sessionId,
      };
    }
  }

  return {
    accessToken,
    email: session.userEmail,
    authMode: accessToken ? 'server_oauth' : 'none',
    sessionId,
  };
}

export async function logoutOAuthSession(req: express.Request): Promise<void> {
  const cookies = parseCookies(req);
  const sessionId = verifySignedTokenValue(cookies[OAUTH_SESSION_COOKIE]);
  if (!sessionId) return;
  const session = await getOAuthSession(sessionId);
  const refreshToken = decryptSecret(session?.encryptedRefreshToken);
  if (refreshToken) {
    try {
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`,
        { method: 'POST' }
      );
    } catch {
      // Best-effort token revocation
    }
  }
  await deleteOAuthSession(sessionId);
}
