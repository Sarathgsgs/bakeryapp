import crypto from 'crypto';
import type { Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';

export const SESSION_COOKIE_NAME = 'vb_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SESSION_RENEW_THRESHOLD_MS = 24 * 60 * 60 * 1000; // Renew daily on activity

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export interface SessionPayload {
  userId: number;
  uid: string;
  email: string;
  iat: number;
  exp: number;
}

export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env['SESSION_SECRET']?.trim();
  if (explicit) {
    return explicit;
  }

  const dbMaterial =
    env['DATABASE_URL']?.trim() ||
    [
      env['SQL_HOST']?.trim(),
      env['SQL_PORT']?.trim(),
      env['SQL_DB_NAME']?.trim(),
      env['SQL_USER']?.trim(),
      env['SQL_PASSWORD']?.trim(),
    ]
      .filter(Boolean)
      .join(':');

  const projectId = env['FIREBASE_PROJECT_ID']?.trim() || firebaseConfig.projectId;
  if (dbMaterial) {
    return crypto
      .createHash('sha256')
      .update(`${dbMaterial}|${projectId}|velour-bakes-session-v1`)
      .digest('hex');
  }

  return EPHEMERAL_FALLBACK_SECRET;
}

function signEncodedPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`v1.${encodedPayload}`)
    .digest('base64url');
}

export function signSessionToken(
  input: { userId: number; uid: string; email: string },
  options: { secret?: string; ttlMs?: number; nowMs?: number } = {},
): string {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? SESSION_TTL_MS;
  const payload: SessionPayload = {
    userId: input.userId,
    uid: input.uid,
    email: input.email,
    iat: nowMs,
    exp: nowMs + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secret = options.secret ?? getSessionSecret();
  const sig = signEncodedPayload(encoded, secret);
  return `v1.${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | null | undefined,
  options: { secret?: string; nowMs?: number } = {},
): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  const [, encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const secret = options.secret ?? getSessionSecret();
  const expectedSig = signEncodedPayload(encoded, secret);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const raw = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<SessionPayload>;
    const nowMs = options.nowMs ?? Date.now();

    if (
      typeof parsed.userId !== 'number' ||
      !Number.isInteger(parsed.userId) ||
      parsed.userId <= 0 ||
      typeof parsed.uid !== 'string' ||
      parsed.uid.trim().length === 0 ||
      typeof parsed.email !== 'string' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number' ||
      nowMs >= parsed.exp
    ) {
      return null;
    }

    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function isHttpsRequest(req: Pick<Request, 'secure' | 'headers'>): boolean {
  if (req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const firstProto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return firstProto === 'https';
}

export function setSessionCookie(
  req: Request,
  res: Response,
  user: { userId: number; uid: string; email: string },
): void {
  const token = signSessionToken(user);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
  });
}

